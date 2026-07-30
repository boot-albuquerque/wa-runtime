'use strict';

// Extrai, do fonte do whatsapp-web.js, cada módulo interno do WhatsApp Web e os
// membros acessados nele. Vira o contrato do registry de bindings.

const fs = require('fs');
const path = require('path');

const ROOT = process.env.WWEBJS_SRC || path.resolve(__dirname, '../../whatsapp-web.js/src');

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
    });
}

const modules = new Map(); // id -> { members:Set, files:Set }

for (const file of walk(ROOT)) {
    const raw = fs.readFileSync(file, 'utf8');
    // Prettier quebra as chamadas em várias linhas; normaliza antes do regex.
    const flat = raw.replace(/\s+/g, ' ');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    const re = /require\(\s*'(WA[A-Za-z0-9_.]*)'\s*\)\s*((?:\.\s*[A-Za-z_$][A-Za-z0-9_$]*)*)/g;
    let m;
    while ((m = re.exec(flat)) !== null) {
        const id = m[1];
        const chain = m[2] || '';
        if (!modules.has(id)) modules.set(id, { members: new Set(), files: new Set() });
        const entry = modules.get(id);
        entry.files.add(rel);

        // Só o primeiro nível interessa como contrato do módulo.
        const first = chain.split('.').map((s) => s.trim()).filter(Boolean)[0];
        if (first) entry.members.add(first);
    }

    // Destructuring: const { Msg, Chat } = window.require('WAWebCollections')
    const reDestr = /const\s*\{([^}]+)\}\s*=\s*window\s*\.\s*require\(\s*'(WA[A-Za-z0-9_.]*)'\s*\)/g;
    while ((m = reDestr.exec(flat)) !== null) {
        const names = m[1].split(',').map((s) => s.split(':')[0].trim()).filter(Boolean);
        const id = m[2];
        if (!modules.has(id)) modules.set(id, { members: new Set(), files: new Set() });
        names.forEach((n) => modules.get(id).members.add(n));
        modules.get(id).files.add(rel);
    }
}

const sorted = [...modules.entries()].sort(([a], [b]) => a.localeCompare(b));

console.log(`módulos: ${sorted.length}`);
console.log(`com membros mapeados: ${sorted.filter(([, v]) => v.members.size > 0).length}`);
console.log(`sem membros (uso direto): ${sorted.filter(([, v]) => v.members.size === 0).length}`);

const out = sorted.map(([id, v]) => ({
    id,
    members: [...v.members].sort(),
    files: [...v.files].sort(),
}));

fs.writeFileSync(
    path.resolve(__dirname, 'bindings.json'),
    JSON.stringify(out, null, 2),
);
console.log('\n-> bindings.json');

// Amostra
console.log('\namostra:');
for (const e of out.slice(0, 8)) {
    console.log(`  ${e.id.padEnd(42)} ${e.members.join(', ') || '(uso direto)'}`);
}
