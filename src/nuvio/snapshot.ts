
import { promises as fs } from "node:fs";
import path from "node:path";

import type {
  AppConfig,
  HealthReport,
  LoadedScraper,
  LoggerLike,
  NuvioSnapshot,
} from "../types.js";

import type {
  CodebergClient
} from "../source/codeberg.js";

import {
  loadScraper,
  logScraperFailure
} from "./loader.js";

import {
  parseNuvioManifest,
  selectScrapers
} from "./manifest.js";

export type SnapshotSource =
  "disk" | "bundled" | "network";

const MAX_PROVIDER_BYTES = 2 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

export class SnapshotManager {

  private current: NuvioSnapshot | null = null;

  private pending:
    Promise<NuvioSnapshot | null> | null = null;

  private lastError: string | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly logger: LoggerLike,
    _client: CodebergClient,
  ) {}

  getSnapshot(): NuvioSnapshot | null {
    return this.current;
  }

  getHealth(): HealthReport {

    const status: HealthReport["status"] =
      this.lastError
        ? this.current ? "degraded" : "error"
        : this.current ? "ok" : "degraded";

    return {
      status,
      sha: this.current?.sha ?? null,

      fetchedAt: this.current
        ? new Date(this.current.fetchedAt).toISOString()
        : null,

      scraperCount:
        this.current?.scrapers.length ?? 0,

      lastError: this.lastError,

      refreshing: this.pending !== null,
    };
  }

  async ensure(): Promise<NuvioSnapshot | null> {

    if (this.current) {
      return this.current;
    }

    return this.refresh(false);
  }

  async refresh(
    force: boolean
  ): Promise<NuvioSnapshot | null> {

    if (this.pending) {
      return this.pending;
    }

    if (!force && this.current) {
      return this.current;
    }

    this.pending = this.readLocalSnapshot();

    try {
      return await this.pending;
    } finally {
      this.pending = null;
    }
  }

  private async readLocalSnapshot():
    Promise<NuvioSnapshot | null> {

    try {

      const directory = path.resolve(
        this.config.bundledDir || "snapshot"
      );

      const statePath = path.join(
        directory,
        "state.json"
      );

      const manifestPath = path.join(
        directory,
        "manifest.json"
      );

      const state = JSON.parse(
        await fs.readFile(statePath, "utf8")
      );

      if (
        typeof state.sha !== "string" ||
        !state.sha ||
        typeof state.fetchedAt !== "number" ||
        !Number.isFinite(state.fetchedAt)
      ) {
        throw new Error(
          "Invalid local snapshot state"
        );
      }

      const manifestBytes =
        await fs.readFile(manifestPath);

      if (
        manifestBytes.length >
        MAX_MANIFEST_BYTES
      ) {
        throw new Error(
          "Local manifest exceeds size limit"
        );
      }

      const manifest =
        parseNuvioManifest(manifestBytes);

      const entries = selectScrapers(
        manifest,
        this.config.disabledScrapers
      );

      if (entries.length === 0) {
        throw new Error(
          "Local manifest has no enabled scrapers"
        );
      }

      const scrapers: LoadedScraper[] = [];

      for (const entry of entries) {

        try {

          if (
            !/^providers\/[A-Za-z0-9_.-]+\.js$/
              .test(entry.filename)
          ) {
            throw new Error(
              "Invalid provider filename"
            );
          }

          const providerPath = path.join(
            directory,
            entry.filename
          );

          const providerBytes =
            await fs.readFile(providerPath);

          if (
            providerBytes.length === 0 ||
            providerBytes.length >
              MAX_PROVIDER_BYTES
          ) {
            throw new Error(
              "Invalid provider file size"
            );
          }

          const scraper = await loadScraper({
            entry,

            code: providerBytes.toString("utf8"),

            tmdbApiKey:
              this.config.tmdbApiKey,

            envSettings:
              this.config.scraperSettings[entry.id]
              ?? {},

            fetchTimeoutMs:
              this.config.httpTimeoutMs,
          });

          scrapers.push(scraper);

          this.logger.info(
            "local_provider_loaded",
            {
              id: entry.id,
              name: entry.name,
              version: entry.version,
            }
          );

        } catch (error) {

          logScraperFailure(
            this.logger,
            entry,
            error
          );
        }
      }

      if (scrapers.length === 0) {
        throw new Error(
          "No local providers could be loaded"
        );
      }

      this.current = {
        sha: state.sha,
        fetchedAt: state.fetchedAt,
        scrapers,
      };

      this.lastError = null;

      this.logger.info(
        "nuvio_local_snapshot_ready",
        {
          source: "bundled",
          directory,
          scrapers: scrapers.length,
        }
      );

      return this.current;

    } catch (error) {

      this.lastError =
        error instanceof Error
          ? error.message
          : String(error);

      this.logger.error(
        "nuvio_local_snapshot_failed",
        {
          error: this.lastError,
        }
      );

      return this.current;
    }
  }
}
