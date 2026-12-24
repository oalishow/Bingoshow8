// Testes das regras do Firestore (firestore.rules) no emulador do Firebase.
//
// Uso: npm run test:rules   (precisa de Java instalado)

import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, getDocs, collection, deleteDoc } from 'firebase/firestore';
import fs from 'node:fs';
import { test, before, after, beforeEach } from 'node:test';

const MINUTE = 60_000;
const claimId = (uuid, offset = 0) => `${uuid}_${Math.floor(Date.now() / MINUTE) + offset}`;

let env;
before(async () => {
    env = await initializeTestEnvironment({
        projectId: 'premioshow-test',
        firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8085 },
    });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'events/ev1'), { hostId: 'host', fullStateJSON: '{}' });
        await setDoc(doc(db, 'events/ev1/games/1'), { calledNumbers: [5] });
        await setDoc(doc(db, 'cards/old-card'), { hostId: 'public-host', eventId: 'ev0', series: 7, numbersString: '[[1]]' });
        await setDoc(doc(db, 'cards/my-card'), { hostId: 'host', eventId: 'ev1', series: 8, numbersString: '[[2]]' });
    });
});

const anon = () => env.unauthenticatedContext().firestore();
const host = () => env.authenticatedContext('host').firestore();
const other = () => env.authenticatedContext('intruso').firestore();
const claim = (uuid) => ({ uuid, series: 0, name: 'Maria', cpf: '123.456.789-09', timestamp: Date.now() });

test('público lê o evento, a rodada e a cartela pelo ID', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'events/ev1')));
    await assertSucceeds(getDoc(doc(anon(), 'events/ev1/games/1')));
    await assertSucceeds(getDoc(doc(anon(), 'cards/my-card')));
});

test('ninguém lista todos os eventos ou cartelas', async () => {
    await assertFails(getDocs(collection(anon(), 'events')));
    await assertFails(getDocs(collection(other(), 'cards')));
});

test('só o dono escreve no evento e nas rodadas', async () => {
    await assertSucceeds(updateDoc(doc(host(), 'events/ev1'), { fullStateJSON: '{"a":1}' }));
    await assertFails(updateDoc(doc(other(), 'events/ev1'), { fullStateJSON: 'x' }));
    await assertFails(updateDoc(doc(anon(), 'events/ev1'), { fullStateJSON: 'x' }));
    await assertSucceeds(setDoc(doc(host(), 'events/ev1/games/2'), { calledNumbers: [] }));
    await assertFails(setDoc(doc(other(), 'events/ev1/games/2'), { calledNumbers: [] }));
});

test('ninguém toma um evento para si', async () => {
    await assertFails(updateDoc(doc(other(), 'events/ev1'), { hostId: 'intruso' }));
    await assertFails(setDoc(doc(other(), 'events/ev2'), { hostId: 'host' }));
    await assertSucceeds(setDoc(doc(other(), 'events/ev2'), { hostId: 'intruso' }));
});

test('público manda um pedido de BINGO com o ID do minuto', async () => {
    await assertSucceeds(setDoc(doc(anon(), 'events/ev1/games/1/bingoClaims', claimId('public-abc')), claim('public-abc')));
});

test('o mesmo aparelho não repete o pedido no mesmo minuto', async () => {
    const ref = (db) => doc(db, 'events/ev1/games/1/bingoClaims', claimId('public-abc'));
    await assertSucceeds(setDoc(ref(anon()), claim('public-abc')));
    await assertFails(setDoc(ref(anon()), claim('public-abc')));
});

test('pedido com ID fora do formato ou de outro minuto é recusado', async () => {
    const col = 'events/ev1/games/1/bingoClaims';
    await assertFails(setDoc(doc(anon(), col, 'qualquer-id'), claim('public-abc')));
    await assertFails(setDoc(doc(anon(), col, claimId('public-xyz')), claim('public-abc')));
    await assertFails(setDoc(doc(anon(), col, claimId('public-abc', -5)), claim('public-abc')));
    await assertSucceeds(setDoc(doc(anon(), col, claimId('public-abc', -1)), claim('public-abc')));
});

test('pedido com código malicioso ou campos extras é recusado', async () => {
    const col = 'events/ev1/games/1/bingoClaims';
    const bad = 'x"><img src=x onerror=alert(1)>';
    await assertFails(setDoc(doc(anon(), col, claimId('ok')), { ...claim(bad) }));
    await assertFails(setDoc(doc(anon(), col, claimId('ok')), { ...claim('ok'), admin: true }));
    await assertFails(setDoc(doc(anon(), 'events/nao-existe/games/1/bingoClaims', claimId('ok')), claim('ok')));
});

test('só o dono lê e apaga os pedidos (têm nome e CPF)', async () => {
    const id = claimId('public-abc');
    await assertSucceeds(setDoc(doc(anon(), 'events/ev1/games/1/bingoClaims', id), claim('public-abc')));
    await assertFails(getDoc(doc(anon(), 'events/ev1/games/1/bingoClaims', id)));
    await assertFails(getDoc(doc(other(), 'events/ev1/games/1/bingoClaims', id)));
    await assertSucceeds(getDoc(doc(host(), 'events/ev1/games/1/bingoClaims', id)));
    await assertSucceeds(deleteDoc(doc(host(), 'events/ev1/games/1/bingoClaims', id)));
});

test('cartela antiga pode ser adotada sem mudar os números', async () => {
    await assertSucceeds(setDoc(doc(other(), 'cards/old-card'), { hostId: 'intruso', eventId: 'ev9', series: 7, numbersString: '[[1]]' }));
});

test('cartela antiga não pode ter os números trocados', async () => {
    await assertFails(setDoc(doc(other(), 'cards/old-card'), { hostId: 'intruso', eventId: 'ev9', series: 7, numbersString: '[[99]]' }));
    await assertFails(setDoc(doc(other(), 'cards/old-card'), { hostId: 'intruso', eventId: 'ev9', series: 1, numbersString: '[[1]]' }));
});

test('cartela de outro organizador não pode ser alterada', async () => {
    await assertFails(setDoc(doc(other(), 'cards/my-card'), { hostId: 'intruso', eventId: 'ev1', series: 8, numbersString: '[[2]]' }));
    await assertSucceeds(setDoc(doc(host(), 'cards/my-card'), { hostId: 'host', eventId: 'ev1', series: 8, numbersString: '[[3]]' }));
});
