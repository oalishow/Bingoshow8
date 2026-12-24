/**
 * Escapa um texto antes de colocá-lo dentro de HTML montado com template
 * strings (innerHTML, janelas de impressão). Serve também para valores dentro
 * de atributos entre aspas, porque escapa aspas simples e duplas.
 *
 * Use sempre que o texto vier do organizador, de um backup, do Firestore ou
 * do público (nomes, prêmios, patrocinadores, títulos, rótulos editáveis).
 */
export function escapeHtml(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Para endereços de imagem (src). Aceita só data:image, blob:, https:, http:
 * e caminhos relativos; qualquer outra coisa (como javascript:) vira vazio.
 */
export function safeImageSrc(value: unknown): string {
    if (typeof value !== 'string') return '';
    const v = value.trim();
    if (/^(data:image\/|blob:|https?:\/\/|\/|\.\/)/i.test(v) || !/^[a-z][a-z0-9+.-]*:/i.test(v)) {
        return escapeHtml(v);
    }
    return '';
}
