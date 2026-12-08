// Compila os módulos do painel e incorpora os recursos estáticos ao worker.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Resolve os arquivos a partir da pasta do script, independentemente do diretório de execução.
const absWorkingDir = fileURLToPath(new URL('.', import.meta.url));
// Empacota o código do navegador em memória para incorporá-lo ao worker.
const browser = await build({
  absWorkingDir,
  entryPoints: ['./client.js'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser'
});
// Gera o worker de hospedagem com HTML, CSS, JavaScript e imagem incorporados.
await build({
  absWorkingDir,
  entryPoints: ['./worker.mjs'],
  outfile: 'dist/server/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  loader: { '.webp': 'binary' },
  // Carrega HTML e CSS como texto e usa o JavaScript já empacotado para o navegador.
  plugins: [
    {
      name: 'dashboard-assets',
      setup(build) {
        build.onLoad({ filter: /[\\/](index\.html|style\.css|client\.js)$/ }, async ({ path }) => ({
          contents: path.endsWith('client.js') ? browser.outputFiles[0].text : await readFile(path, 'utf8'),
          loader: 'text'
        }));
      }
    }
  ]
});
