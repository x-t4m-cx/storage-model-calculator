import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const version = process.env.GITHUB_SHA ?? 'local';
if (!/^[a-f0-9]{40}$|^local$/.test(version)) throw new Error('Некорректная версия сборки');

const output = '_site';
mkdirSync(output, { recursive: true });
for (const file of ['index.html', 'app.js', 'model.js', 'system.js', 'charts.js', 'generator.js', 'styles.css']) {
    const source = readFileSync(file, 'utf8');
    // Одинаковая версия во всех импортах, включая вложенные зависимости генератора.
    const content = source.replace(/(["'])(\.\/[\w-]+\.(?:js|css))\1/g, `$1$2?v=${version}$1`);
    writeFileSync(`${output}/${file}`, content);
}
copyFileSync('.nojekyll', `${output}/.nojekyll`);
cpSync('assets', `${output}/assets`, { recursive: true });
