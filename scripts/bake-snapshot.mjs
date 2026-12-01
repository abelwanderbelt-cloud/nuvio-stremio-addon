
import { promises as fs } from "node:fs";
import path from "node:path";

const source = path.resolve("local-providers");
const destination = path.resolve("snapshot");

async function bake() {
  const manifest = JSON.parse(
    await fs.readFile(
      path.join(source, "manifest.json"),
      "utf8"
    )
  );

  if (!Array.isArray(manifest.scrapers)) {
    throw new Error("Manifesto inválido");
  }

  const enabled = manifest.scrapers.filter(
    entry => entry.enabled !== false
  );

  if (!enabled.length) {
    throw new Error("Nenhum provider habilitado");
  }

  for (const entry of enabled) {
    if (!/^providers\/[A-Za-z0-9_.-]+\.js$/.test(
      entry.filename
    )) {
      throw new Error("Caminho de provider inválido");
    }

    await fs.access(
      path.join(source, entry.filename)
    );
  }

  await fs.rm(destination, {
    recursive: true,
    force: true
  });

  await fs.cp(source, destination, {
    recursive: true
  });

  await fs.writeFile(
    path.join(destination, "state.json"),
    JSON.stringify({
      sha: "local-provider",
      fetchedAt: Date.now()
    })
  );

  console.log(
    `Snapshot criado: ${enabled.length} provider(s)`
  );
}

bake().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
