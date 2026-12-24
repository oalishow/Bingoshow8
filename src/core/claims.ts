// Pedidos de "BINGO!" enviados pelo público e pela cartela digital.
//
// Cada pedido é gravado com o ID "<identificador>_<minuto>". As regras do
// Firestore só aceitam esse formato e não deixam regravar um pedido, então
// o mesmo aparelho ou cartela consegue mandar no máximo um pedido por minuto
// em cada rodada. Depois de um minuto, um novo pedido volta a ser aceito.

export const CLAIM_WINDOW_MS = 60_000;

export function claimDocId(uuid: string, now: number = Date.now()): string {
    return `${uuid}_${Math.floor(now / CLAIM_WINDOW_MS)}`;
}

const DEVICE_KEY = 'premioshow_device_id';

/**
 * Identificador fixo deste aparelho no Painel do Público. Fica guardado no
 * navegador, para que "Bloquear Jogador" no painel do organizador continue
 * valendo depois que a página é recarregada.
 */
export function getDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): string {
    try {
        const saved = storage?.getItem(DEVICE_KEY);
        if (saved && /^[a-z0-9]{8,32}$/.test(saved)) return saved;
    } catch { /* navegador sem armazenamento */ }
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    try { storage?.setItem(DEVICE_KEY, id); } catch { /* ignora */ }
    return id;
}

function safeStorage(): Storage | null {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
