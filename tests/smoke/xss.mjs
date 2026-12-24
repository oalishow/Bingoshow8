// Teste contra injeção de HTML: nomes, prêmios, patrocinadores, rodadas,
// cardápio e rótulos com código HTML precisam aparecer como texto, sem
// executar nada.
//
// Roteiro: abre o painel, grava no estado salvo textos maliciosos em vários
// campos, recarrega e passa pelas telas que mostram esses textos.
//
// Uso: npm run test:xss (precisa de `npm run build` antes; o test:smoke já compila)

import { preview } from 'vite';
import puppeteer from 'puppeteer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await preview({ root, preview: { port: 4319, strictPort: true, open: false }, logLevel: 'warn' });
const baseUrl = 'http://localhost:4319/';
const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
});

const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
await page.setRequestInterception(true);
page.on('request', (req) => (new URL(req.url()).hostname === 'localhost' || req.url().startsWith('data:') ? req.continue() : req.abort()));
page.on('dialog', (d) => d.accept());
await page.evaluateOnNewDocument(() => {
    window.open = () => null;
    window.print = () => {};
    // O app salva o estado ao sair da página; por isso o estado de teste é
    // gravado aqui, antes do app carregar.
    const pending = sessionStorage.getItem('xss_state');
    if (pending) {
        localStorage.setItem('bingoShowState', pending);
        sessionStorage.removeItem('xss_state');
    }
});

const PAYLOAD = (tag) => `<img src=x data-xss="${tag}" onerror="window.__xss=(window.__xss||[]).concat('${tag}')">`;
const click = (s) => page.evaluate((s) => document.querySelector(s)?.click(), s);
async function waitFor(fn, what, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        try { if (await fn()) return; } catch { /* página recarregando */ }
        await sleep(100);
    }
    throw new Error(`tempo esgotado esperando: ${what}`);
}
const waitPanel = () => waitFor(() => page.evaluate(() => document.querySelectorAll('[id^="master-cell-"]').length === 75), 'painel carregado');
const injected = () => page.evaluate(() => ({
    ran: window.__xss || [],
    tags: Array.from(document.querySelectorAll('[data-xss]')).map((e) => e.getAttribute('data-xss')),
}));

let failed = false;
const problems = [];
async function check(name, fn) {
    process.stdout.write(`- ${name} ... `);
    try {
        await fn();
        await sleep(600);
        const r = await injected();
        if (r.ran.length || r.tags.length) {
            problems.push(`${name}: ${[...new Set([...r.ran, ...r.tags])].join(', ')}`);
            console.log('INJETOU');
        } else console.log('ok');
    } catch (err) {
        failed = true;
        console.log('FALHOU');
        console.error(err);
    }
}

try {
    await page.goto(baseUrl, { waitUntil: 'load' });
    await waitPanel();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.evaluate(() => {
        const P = (tag) => `<img src=x data-xss="${tag}" onerror="window.__xss=(window.__xss||[]).concat('${tag}')">`;
        const st = JSON.parse(localStorage.getItem('bingoShowState'));
        const g1 = st.gamesData['1'];
        g1.name = P('rodada');
        g1.prizes.prize1 = P('premio');
        g1.winners = [{ id: 1, name: P('ganhador'), prize: P('premio-ganho'), gameNumber: '1', bingoType: 'prize1', numbers: [] }];
        if (st.gamesData['Brindes']) {
            st.gamesData['Brindes'].winners = [{ id: 2, name: P('brinde'), prize: P('brinde-premio'), gameNumber: 'Brinde', bingoType: 'Sorteio', cartela: P('cartela') }];
        }
        st.menuItems = [P('cardapio')];
        st.appLabels.prize1Label = P('rotulo');
        st.appConfig.globalSponsor = { name: P('patrocinador'), image: 'javascript:window.__xss=["imagem"]' };
        sessionStorage.setItem('xss_state', JSON.stringify(st));
    });
    await page.reload({ waitUntil: 'load' });
    await waitPanel();

    await check('lista de rodadas e prêmios', async () => {});
    await check('rodada ativa com prêmio e rótulo', async () => {
        await click('.game-item[data-game-number="1"] .play-btn');
    });
    await check('quadro de ganhadores', async () => {
        await click('#show-winners-board-btn');
    });
    await check('intervalo com cardápio', async () => {
        await page.keyboard.press('Escape');
        await click('#interval-btn');
        await sleep(1500);
        await click('#close-break-modal-btn');
    });
    await check('configurações: patrocinadores e rótulos', async () => {
        await click('#show-settings-btn');
        await click('#tab-sponsors');
        await sleep(300);
        await click('#tab-labels');
    });
    await check('nome do ganhador digitado ao conferir bingo', async () => {
        await click('#close-settings-btn');
        await click('#verify-btn-top');
        await sleep(300);
        await click('#confirm-prize1-btn');
        await sleep(300);
        await page.evaluate(() => {
            const i = document.getElementById('winner-name-input');
            if (i) i.value = '<img src=x data-xss="digitado" onerror="window.__xss=[1]">';
        });
        await click('#register-winner-btn');
        await sleep(800);
        await click('#show-winners-board-btn');
    });
    const shown = await page.evaluate(() => document.body.innerText.includes('<img src=x'));
    process.stdout.write('- os textos aparecem como texto ... ');
    if (shown) console.log('ok');
    else { console.log('FALHOU'); failed = true; }
} catch (err) {
    failed = true;
    console.error(err);
} finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
}

if (problems.length) {
    console.error('\nHTML injetado executou ou virou elemento em:');
    for (const p of problems) console.error('  ' + p);
    failed = true;
}
if (failed) process.exit(1);
console.log('\nNenhuma injeção de HTML.');
