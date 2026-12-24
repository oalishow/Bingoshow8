// Sorteios com aleatoriedade forte (crypto.getRandomValues), sem o viés e a
// previsibilidade do Math.random.
//
// Os testes automáticos precisam de sorteios repetíveis. Para isso eles
// definem window.__PREMIOSHOW_TEST_RANDOM__ com um gerador de semente fixa;
// só nesse caso o app usa esse gerador. Quem define a variável já controla o
// próprio navegador, então isso não abre brecha para o público.

type TestRandom = () => number;

function testRandom(): TestRandom | null {
    const fn = (globalThis as any).__PREMIOSHOW_TEST_RANDOM__;
    return typeof fn === 'function' ? fn : null;
}

/** Inteiro uniforme entre 0 e max - 1. */
export function randomIndex(max: number): number {
    if (!Number.isFinite(max) || max <= 0) return 0;
    const t = testRandom();
    if (t) return Math.floor(t() * max);
    const limit = Math.floor(0x100000000 / max) * max; // evita viés do módulo
    const buf = new Uint32Array(1);
    let x: number;
    do {
        crypto.getRandomValues(buf);
        x = buf[0];
    } while (x >= limit);
    return x % max;
}

/** Inteiro uniforme entre min e max, incluindo os dois. */
export function randomIntInclusive(min: number, max: number): number {
    return min + randomIndex(max - min + 1);
}

/** Texto aleatório em base 36 (letras minúsculas e números). */
export function randomToken(length: number): string {
    const t = testRandom();
    if (t) {
        let s = '';
        while (s.length < length) s += t().toString(36).substring(2);
        return s.substring(0, length);
    }
    const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
    let s = '';
    for (let i = 0; i < length; i++) s += alphabet[randomIndex(alphabet.length)];
    return s;
}

/** UUID v4 para cartelas. */
export function randomUUID(): string {
    const t = testRandom();
    if (!t && typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    const next = t || (() => randomIndex(0x10000) / 0x10000);
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (next() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}
