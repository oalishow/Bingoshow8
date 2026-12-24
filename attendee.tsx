function getLetterForNumber(number: number): string {
    if (number >= 1 && number <= 15) return 'B';
    if (number >= 16 && number <= 30) return 'I';
    if (number >= 31 && number <= 45) return 'N';
    if (number >= 46 && number <= 60) return 'G';
    if (number >= 61 && number <= 75) return 'O';
    return '';
}

import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, GoogleAuthProvider, FacebookAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'firebase/auth';
import { getFirestore, doc, onSnapshot, getDoc, collection, setDoc } from 'firebase/firestore';
import QRCode from 'qrcode';
import { registerSW } from 'virtual:pwa-register';
import firebaseConfig from './firebase-applet-config.json';
import './index.css';
import './src/styles/attendee.css';
import confetti from 'canvas-confetti';
import { escapeHtml, safeImageSrc } from './src/core/html';
import { claimDocId, getDeviceId } from './src/core/claims';

// Auto reload on stale chunk or module load errors after app updates
window.addEventListener('error', (event) => {
    const msg = (event.message || '') + ' ' + (event.error?.message || '');
    if (
        msg.includes('Loading chunk') ||
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('Importing a module script failed') ||
        msg.includes('is not a valid JavaScript MIME type') ||
        msg.includes('error loading dynamically imported module')
    ) {
        console.warn('[Attendee] Chunk desatualizado detectado pós-atualização. Recarregando painel público...');
        window.location.reload();
    }
});

try {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        registerSW({
            immediate: true,
            onNeedRefresh() {
                console.log('[Attendee] Nova versão do app detectada, atualizando...');
                window.location.reload();
            },
            onOfflineReady() {
                console.log('[Attendee] Painel público pronto para uso offline');
            }
        });
    }
} catch (e) {
    console.warn('[Attendee] Service worker skipped:', e);
}

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

async function initializeAttendeeApp() {
    const offlineOverlay = document.getElementById('attendee-offline-overlay');
    const onlineModal = document.getElementById('attendee-online-modal');
    
    const errorOverlay = document.getElementById('attendee-error-overlay')!;
    const errorMessage = document.getElementById('attendee-error-message')!;

    const showFatalError = (msg: string) => {
        if (contentContainer) contentContainer.classList.add('hidden');
        if (waitingScreen) waitingScreen.classList.add('hidden');
        if (errorOverlay) {
            errorMessage.textContent = msg;
            errorOverlay.classList.remove('hidden');
            errorOverlay.classList.add('flex');
        }
    };

    window.addEventListener('offline', () => {
        if (offlineOverlay) {
            offlineOverlay.classList.remove('hidden');
            offlineOverlay.classList.add('flex');
        }
    });

    window.addEventListener('online', () => {
        if (offlineOverlay) {
            offlineOverlay.classList.add('hidden');
            offlineOverlay.classList.remove('flex');
        }
        if (onlineModal) {
            onlineModal.classList.remove('hidden');
            onlineModal.classList.add('flex');
            setTimeout(() => {
                onlineModal.classList.add('hidden');
                onlineModal.classList.remove('flex');
            }, 3000);
        }
    });
    const urlParams = new URLSearchParams(window.location.search);
    let targetEventId = urlParams.get('event')?.trim();
    
    // Tenta recuperar do storage local caso tenha aberto sem query param
    if (!targetEventId) {
        try {
            targetEventId = localStorage.getItem('last_bingo_event_id') || '';
        } catch (e) {}
    } else {
        try {
            localStorage.setItem('last_bingo_event_id', targetEventId);
        } catch (e) {}
    }

    const statusBanner = document.getElementById('attendee-status-banner')!;
    const contentContainer = document.getElementById('attendee-content')!;
    
    // Waiting Screen Elements
    const waitingScreen = document.getElementById('attendee-waiting-screen')!;
    const waitingLogo = document.getElementById('waiting-logo') as HTMLImageElement;
    const waitingAppName = document.getElementById('waiting-app-name')!;
    const waitingTitle = document.getElementById('waiting-title')!;
    const waitingMessage = document.getElementById('waiting-message')!;
    
    const appNameEl = document.getElementById('attendee-app-name')!;
    const gameNameEl = document.getElementById('attendee-game-name')!;
    const prizesEl = document.getElementById('attendee-prizes')!;
    const logoEl = document.getElementById('attendee-logo') as HTMLImageElement;
    
    const lastNumberEl = document.getElementById('attendee-last-number')!;
    const lastNumberBallEl = document.getElementById('attendee-last-number-ball')!;
    const lastCardEl = document.getElementById('attendee-last-card')!;
    const lastTitleEl = document.getElementById('attendee-last-title')!;
    const recentCardEl = document.getElementById('attendee-recent-card')!;
    const recentTitleEl = document.getElementById('attendee-recent-title')!;
    
    const recentNumbersEl = document.getElementById('attendee-recent-numbers')!;
    const boardRowsContainer = document.getElementById('attendee-board-rows')!;
    const overlayEl = document.getElementById('attendee-overlay')!;
    const bingoOverlayEl = document.getElementById('attendee-bingo-overlay')!;
    const bingoOverlayTitleEl = document.getElementById('bingo-overlay-title')!;
    const bingoOverlayMsgEl = document.getElementById('bingo-overlay-msg')!;
    const overlayIconEl = document.getElementById('overlay-icon')!;
    const overlayTitleEl = document.getElementById('overlay-title')!;
    const overlayMsgEl = document.getElementById('overlay-msg')!;

    const attendeeAuctionCard = document.getElementById('attendee-auction-card')!;
    const attendeeAuctionItem = document.getElementById('attendee-auction-item')!;
    const attendeeAuctionBid = document.getElementById('attendee-auction-bid')!;


    if (!targetEventId) {
        showFatalError('Para acompanhar o sorteio ao vivo pelo Painel do Público, abra o Painel Principal do PrêmioShow e clique em "Ao Vivo" ou escaneie o QR Code exibido na tela.');
        return;
    }

    try {
        // await signInAnonymously(auth);
    } catch (e: any) {
        showFatalError(`Erro de conexão com o painel: ${e.message}`);
        return;
    }

    const currentLetters = ['B', 'I', 'N', 'G', 'O'];
    
    const BINGO_CONFIG: Record<string, { min: number; max: number }> = {
        'B': { min: 1, max: 15 },
        'I': { min: 16, max: 30 },
        'N': { min: 31, max: 45 },
        'G': { min: 46, max: 60 },
        'O': { min: 61, max: 75 },
        'A': { min: 1, max: 15 },
        'J': { min: 16, max: 30 },
        'U': { min: 31, max: 45 },
        'D': { min: 46, max: 60 },
        'E': { min: 61, max: 75 },
    };

    function isLightColor(color: string) {
        if (!color) return false;
        let hex = color.replace('#', '');
        if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
        const r = parseInt(hex.substring(0, 2), 16);
        const g = parseInt(hex.substring(2, 2), 16);
        const b = parseInt(hex.substring(4, 2), 16);
        const brightness = ((r * 299) + (g * 587) + (b * 114)) / 1000;
        return brightness > 155;
    }

    let currentConfigLetters = currentLetters;
    let renderedLetters: string[] = [];
    let previousDrawnCount = 0;
    let lastBingoTs = 0;
    let lastRoundTs = 0;
    let isInitialLoad = true;
    let isVerifyingState = false;

    function renderBoardRows(letters: string[], activeColor?: string) {
        if (renderedLetters.join('') === letters.join('')) return;
        renderedLetters = letters;
        boardRowsContainer.innerHTML = '';

        letters.forEach((letter, index) => {
            const rowWrapper = document.createElement('div');
            rowWrapper.className = 'flex flex-row items-stretch border border-brand-border rounded-lg min-h-[48px] sm:min-h-[56px] relative z-10 overflow-hidden';

            const letterCol = document.createElement('div');
            letterCol.className = 'flex items-center justify-center w-12 sm:w-16 border-r border-brand-border bg-brand-card';
            const letterText = document.createElement('span');
            letterText.className = 'text-3xl sm:text-4xl font-black transition-colors duration-300';
            letterText.style.color = activeColor || '#38bdf8';
            letterText.textContent = letter;
            letterCol.appendChild(letterText);
            
            letterText.id = `attendee-letter-${index}`;

            const numbersCol = document.createElement('div');
            numbersCol.className = 'flex-1 flex flex-wrap gap-1.5 sm:gap-2 items-center p-1.5 sm:p-2 bg-brand-bg transition-colors duration-300';
            numbersCol.id = `attendee-row-${index}`;

            rowWrapper.appendChild(letterCol);
            rowWrapper.appendChild(numbersCol);
            boardRowsContainer.appendChild(rowWrapper);
        });
    }

    renderBoardRows(currentLetters);

    let lastNumbersStr = '';
    let lastAuctionStr = '';
    let lastRoundStatusStr = '';
    let lastLabelsStr = '';
    let lastWinnersStr = '';
    let lastSponsorsStr = '';

    function updateSponsorsDisplay(config: any, activeCalledNumber?: number | null) {
        const sponsorsSection = document.getElementById('attendee-sponsors-section');
        const sponsorsList = document.getElementById('attendee-sponsors-list');
        const waitingSponsorsSection = document.getElementById('waiting-sponsors-section');
        const waitingSponsorsList = document.getElementById('waiting-sponsors-list');
        const lastSponsorBadge = document.getElementById('attendee-last-sponsor-badge');

        if (!config || config.showSponsorsOnMobile !== true) {
            if (sponsorsSection) sponsorsSection.classList.add('hidden');
            if (waitingSponsorsSection) waitingSponsorsSection.classList.add('hidden');
            if (lastSponsorBadge) lastSponsorBadge.remove();
            return;
        }

        // Collect all sponsors
        const sponsorItems: { name: string; type?: string; image?: string }[] = [];
        const seenNames = new Set<string>();

        const addSponsor = (name?: string, type?: string, image?: string) => {
            if (!name || typeof name !== 'string') return;
            const cleanName = name.trim();
            if (!cleanName || seenNames.has(cleanName.toLowerCase())) return;
            seenNames.add(cleanName.toLowerCase());
            sponsorItems.push({ name: cleanName, type, image });
        };

        if (config.globalSponsor?.name) {
            addSponsor(config.globalSponsor.name, 'Patrocinador Master', config.globalSponsor.image);
        }

        if (Array.isArray(config.generalSponsors)) {
            config.generalSponsors.forEach((sp: any) => {
                if (sp && sp.name) addSponsor(sp.name, 'Patrocinador', sp.image);
            });
        }

        if (config.extraCardSponsor?.name) {
            addSponsor(config.extraCardSponsor.name, 'Apoiador Oficial', config.extraCardSponsor.image);
        }

        if (config.prizeDrawSponsor?.name) {
            addSponsor(config.prizeDrawSponsor.name, 'Patrocinador de Prêmios', config.prizeDrawSponsor.image);
        }

        if (config.sponsorsByNumber && typeof config.sponsorsByNumber === 'object') {
            Object.values(config.sponsorsByNumber).forEach((sp: any) => {
                if (sp && sp.name) addSponsor(sp.name, 'Apoiador', sp.image);
            });
        }

        if (sponsorItems.length === 0) {
            if (sponsorsSection) sponsorsSection.classList.add('hidden');
            if (waitingSponsorsSection) waitingSponsorsSection.classList.add('hidden');
        } else {
            if (sponsorsSection && sponsorsList) {
                sponsorsSection.classList.remove('hidden');
                sponsorsList.innerHTML = sponsorItems.map(sp => `
                    <div class="flex items-center gap-2.5 p-2 bg-brand-bg rounded-lg border border-brand-border/80 shadow-sm">
                        ${sp.image ? `<img src="${safeImageSrc(sp.image)}" alt="${escapeHtml(sp.name)}" class="w-8 h-8 object-contain rounded bg-white p-0.5" />` : `<div class="w-8 h-8 rounded-md bg-amber-500/10 dark:bg-amber-500/20 text-amber-500 flex items-center justify-center font-bold text-sm">🏢</div>`}
                        <div class="flex flex-col min-w-0 flex-1">
                            <span class="text-xs sm:text-sm font-black text-slate-800 dark:text-white truncate">${escapeHtml(sp.name)}</span>
                            ${sp.type ? `<span class="text-[10px] font-bold text-amber-500 uppercase tracking-wider">${escapeHtml(sp.type)}</span>` : ''}
                        </div>
                    </div>
                `).join('');
            }

            if (waitingSponsorsSection && waitingSponsorsList) {
                waitingSponsorsSection.classList.remove('hidden');
                waitingSponsorsSection.classList.add('flex');
                waitingSponsorsList.innerHTML = sponsorItems.map(sp => `
                    <span class="inline-flex items-center gap-1.5 px-3 py-1 bg-brand-card/90 rounded-full border border-brand-border text-xs font-bold text-slate-700 dark:text-slate-200 shadow-sm">
                        <span>🏢</span> ${escapeHtml(sp.name)}
                    </span>
                `).join('');
            }
        }

        // Number-specific sponsor badge for the last drawn ball
        if (activeCalledNumber && config.sponsorsByNumber && config.sponsorsByNumber[activeCalledNumber]) {
            const numSponsor = config.sponsorsByNumber[activeCalledNumber];
            if (numSponsor && numSponsor.name) {
                const lastCard = document.getElementById('attendee-last-card');
                let badge = document.getElementById('attendee-last-sponsor-badge');
                if (!badge && lastCard) {
                    badge = document.createElement('div');
                    badge.id = 'attendee-last-sponsor-badge';
                    lastCard.appendChild(badge);
                }
                if (badge) {
                    badge.className = 'mt-2 text-xs font-bold text-amber-500 bg-amber-500/10 px-3 py-1 rounded-full border border-amber-500/30 flex items-center gap-1.5 animate-bounce-in z-10';
                    badge.innerHTML = `<span>🎁 Patrocinador:</span> <strong class="text-slate-800 dark:text-white">${escapeHtml(numSponsor.name)}</strong>`;
                }
            } else if (lastSponsorBadge) {
                lastSponsorBadge.remove();
            }
        } else if (lastSponsorBadge) {
            lastSponsorBadge.remove();
        }
    }

    const connBadge = document.getElementById('attendee-conn-badge');
    const connDot = document.getElementById('attendee-conn-dot');
    const connLabel = document.getElementById('attendee-conn-label');

    let currentConnStatus: 'connected' | 'reconnecting' | 'disconnected' = 'reconnecting';
    let unsubscribeSnapshot: (() => void) | null = null;
    let fallbackPollTimer: any = null;

    function updateConnectionIndicator(status: 'connected' | 'reconnecting' | 'disconnected', label?: string) {
        currentConnStatus = status;
        if (!connBadge || !connDot || !connLabel) return;

        if (status === 'connected') {
            connBadge.className = 'px-2.5 py-1 bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 rounded-full text-[10px] sm:text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer hover:scale-105 active:scale-95';
            connDot.className = 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse';
            connLabel.textContent = label || 'Ao Vivo';
            connBadge.title = 'Conectado em tempo real ao sorteio. Toque para atualizar.';
            if (statusBanner) statusBanner.classList.add('hidden');
        } else if (status === 'reconnecting') {
            connBadge.className = 'px-2.5 py-1 bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded-full text-[10px] sm:text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer hover:scale-105 active:scale-95';
            connDot.className = 'w-2 h-2 rounded-full bg-amber-500 animate-ping';
            connLabel.textContent = label || 'Reconectando...';
            connBadge.title = 'Tentando restabelecer sinal. Toque para forçar atualização.';
        } else {
            connBadge.className = 'px-2.5 py-1 bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 rounded-full text-[10px] sm:text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer hover:scale-105 active:scale-95';
            connDot.className = 'w-2 h-2 rounded-full bg-rose-500';
            connLabel.textContent = label || 'Sem Sinal (Atualizar)';
            connBadge.title = 'Conexão interrompida. Toque para atualizar.';
        }
    }

    async function forceCheckLive() {
        if (!targetEventId) return;
        try {
            const snap = await getDoc(doc(db, "events", targetEventId));
            if (snap.exists()) {
                handleEventSnapshotData(snap.data());
                updateConnectionIndicator('connected');
            }
        } catch (e: any) {
            console.warn('[Attendee] Force check error:', e);
            const isQuota = e?.code === 'resource-exhausted' || (e?.message && e.message.includes('quota'));
            updateConnectionIndicator(isQuota ? 'reconnecting' : 'disconnected', isQuota ? 'Cota limite' : 'Sem sinal');
        }
    }

    connBadge?.addEventListener('click', () => {
        updateConnectionIndicator('reconnecting', 'Atualizando...');
        forceCheckLive();
    });

    function setupSnapshotListener() {
        if (unsubscribeSnapshot) {
            try { unsubscribeSnapshot(); } catch (e) {}
            unsubscribeSnapshot = null;
        }
        if (!targetEventId) return;

        updateConnectionIndicator('reconnecting', 'Conectando...');

        try {
            unsubscribeSnapshot = onSnapshot(
                doc(db, "events", targetEventId),
                (docSnap) => {
                    if (docSnap.exists()) {
                        updateConnectionIndicator('connected');
                        handleEventSnapshotData(docSnap.data());
                    } else {
                        handleEventSnapshotData(null);
                        updateConnectionIndicator('connected');
                    }
                },
                (error: any) => {
                    console.warn("[Attendee] Erro no listener do painel público (fallback ativo):", error?.code, error?.message);
                    const isQuota = error?.code === 'resource-exhausted' || (error?.message && error.message.includes('quota'));
                    updateConnectionIndicator('reconnecting', isQuota ? 'Limite de cota atingido' : 'Reconectando...');
                    startFallbackPolling();
                }
            );
        } catch (err: any) {
            console.warn("[Attendee] Falha ao registrar onSnapshot:", err);
            updateConnectionIndicator('disconnected');
            startFallbackPolling();
        }
    }

    function startFallbackPolling() {
        if (fallbackPollTimer) return;
        const poll = async () => {
            if (!targetEventId) return;
            try {
                const snap = await getDoc(doc(db, "events", targetEventId));
                if (snap.exists()) {
                    handleEventSnapshotData(snap.data());
                    updateConnectionIndicator('connected');
                }
            } catch (err: any) {
                console.warn('[Attendee] Polling fetch error:', err?.code, err?.message);
                const isQuota = err?.code === 'resource-exhausted' || (err?.message && err.message.includes('quota'));
                updateConnectionIndicator(isQuota ? 'reconnecting' : 'disconnected', isQuota ? 'Limite de cota' : 'Sem sinal');
            }
            const jitter = 4000 + Math.random() * 2500;
            fallbackPollTimer = setTimeout(poll, jitter);
        };
        fallbackPollTimer = setTimeout(poll, 1500);
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            console.log('[Attendee] Retornou para primeiro plano, verificando atualizações...');
            forceCheckLive();
            if (currentConnStatus !== 'connected') {
                setupSnapshotListener();
            }
        }
    });

    window.addEventListener('online', () => {
        console.log('[Attendee] Conexão restabelecida.');
        setupSnapshotListener();
        forceCheckLive();
    });

    function handleEventSnapshotData(eventData: any) {
        if (!eventData) {
            waitingAppName.textContent = 'PrêmioShow';
            waitingTitle.textContent = 'Aguardando Início';
            waitingMessage.textContent = 'Conectado à sala! Aguardando o organizador iniciar a primeira rodada...';
            contentContainer.classList.add('hidden');
            contentContainer.classList.remove('flex');
            waitingScreen.classList.remove('hidden');
            waitingScreen.classList.add('flex');
            return;
        }

        if (eventData.isReset) {
            showFatalError('O evento foi encerrado ou resetado pelo organizador. Feche esta página e escaneie o novo QR Code caso um novo evento tenha sido iniciado.');
            if (waitingScreen) waitingScreen.classList.add('hidden');
            if (contentContainer) contentContainer.classList.add('hidden');
            return;
        }
        
        if (!eventData.activeGameNumber) {
            // Populate waiting screen
            if (eventData.fullStateJSON) {
                try {
                    const state = JSON.parse(eventData.fullStateJSON);
                    const config = state.appConfig;
                    (window as any).currentConfig = config;
                    waitingAppName.textContent = config.bingoTitle || 'PrêmioShow';
                    if (config.customLogoBase64) {
                        waitingLogo.src = config.customLogoBase64;
                        waitingLogo.classList.remove('hidden');
                    } else {
                        waitingLogo.classList.add('hidden');
                    }
                    updateSponsorsDisplay(config);
                } catch(e) {}
            }
            
            contentContainer.classList.add('hidden');
            contentContainer.classList.remove('flex');
            waitingScreen.classList.remove('hidden');
            waitingScreen.classList.add('flex');
            statusBanner.classList.add('hidden');
            
            lastNumbersStr = '';
            lastAuctionStr = '';
            lastRoundStatusStr = '';
            return;
        }
        
        waitingScreen.classList.add('hidden');
        waitingScreen.classList.remove('flex');
        statusBanner.classList.add('hidden');
        contentContainer.classList.remove('hidden');
        contentContainer.classList.add('flex');
        
        // Cache parsed full state to avoid JSON.parse overhead on every ball
        if (eventData.fullStateJSON) {
            if ((window as any)._lastFullStateRaw !== eventData.fullStateJSON) {
                (window as any)._lastFullStateRaw = eventData.fullStateJSON;
                try {
                    (window as any)._cachedState = JSON.parse(eventData.fullStateJSON);
                } catch(e) {}
            }
        }
        
        const state = (window as any)._cachedState || {};
        
        // Merge lightweight liveRound if present
        if (eventData.liveRound) {
            const live = eventData.liveRound;
            if (!state.gamesData) state.gamesData = {};
            const activeKey = live.activeGameNumber ? String(live.activeGameNumber) : (eventData.activeGameNumber ? String(eventData.activeGameNumber) : '');
            if (activeKey) {
                if (!state.gamesData[activeKey]) state.gamesData[activeKey] = {};
                state.gamesData[activeKey].calledNumbers = live.calledNumbers || [];
                state.gamesData[activeKey].winners = live.winners || [];
                state.gamesData[activeKey].prizes = live.prizes || {};
                state.gamesData[activeKey].color = live.color || '#38bdf8';
            }
            state.pendingNumber = live.pendingNumber;
            state.auction = live.auction;
            state.latestBingoTimestamp = live.latestBingoTimestamp;
            state.latestRoundTimestamp = live.latestRoundTimestamp;
            state.latestUndoTimestamp = live.latestUndoTimestamp;
        }

        if (eventData.fullStateJSON || eventData.liveRound) {
            try {
                const activeKey = eventData.activeGameNumber ? String(eventData.activeGameNumber) : '';
                const game = state.gamesData ? (state.gamesData[activeKey] || state.gamesData[eventData.activeGameNumber]) : null;
                const config = state.appConfig || {};
                (window as any).currentConfig = config;
                
                (window as any).currentActiveGame = eventData.activeGameNumber;
                (window as any).currentBingoTitle = config.bingoTitle;

                    const pixConfigStr = JSON.stringify({ key: config.pixKey || '', qrUrl: config.pixQrCodeUrl || '', title: config.pixTitle || '' });
                    if ((window as any).lastPixConfigStr !== pixConfigStr) {
                        (window as any).lastPixConfigStr = pixConfigStr;
                        const pixKey = config.pixKey ? config.pixKey.trim() : '';
                        const pixQrImg = document.getElementById('pix-qr-img-attendee') as HTMLImageElement;
                        const pixQrPlaceholder = document.getElementById('pix-qr-placeholder-attendee');
                        const pixDisplay = document.getElementById('pix-key-display-attendee');

                        if (pixDisplay) {
                            pixDisplay.textContent = pixKey ? `Chave: ${pixKey}` : 'Sem chave PIX cadastrada';
                        }

                        if (config.pixQrCodeUrl) {
                            if (pixQrImg) {
                                pixQrImg.src = config.pixQrCodeUrl;
                                pixQrImg.classList.remove('hidden');
                            }
                            if (pixQrPlaceholder) pixQrPlaceholder.classList.add('hidden');
                        } else if (pixKey) {
                            QRCode.toDataURL(pixKey, {
                                width: 250,
                                margin: 2,
                                color: { dark: '#059669', light: '#ffffff' }
                            }).then(url => {
                                if (pixQrImg) {
                                    pixQrImg.src = url;
                                    pixQrImg.classList.remove('hidden');
                                }
                                if (pixQrPlaceholder) pixQrPlaceholder.classList.add('hidden');
                            }).catch(err => {
                                console.error("Erro ao gerar QR Code PIX no painel público:", err);
                                if (pixQrPlaceholder) {
                                    pixQrPlaceholder.textContent = "Chave PIX configurada.";
                                    pixQrPlaceholder.classList.remove('hidden');
                                }
                            });
                        } else {
                            if (pixQrImg) pixQrImg.classList.add('hidden');
                            if (pixQrPlaceholder) {
                                pixQrPlaceholder.textContent = "Chave PIX não cadastrada.";
                                pixQrPlaceholder.classList.remove('hidden');
                            }
                        }
                    }
                    // Dev PIX Config
                    const devPixConfigStr = JSON.stringify({ key: config.devPixKey || '', qrUrl: config.devPixQrCodeUrl || '' });
                    if ((window as any).lastDevPixConfigStr !== devPixConfigStr) {
                        (window as any).lastDevPixConfigStr = devPixConfigStr;
                        const devKey = config.devPixKey ? config.devPixKey.trim() : '';
                        const devQrImg = document.getElementById('dev-pix-qr-img-attendee') as HTMLImageElement;
                        const devQrPlaceholder = document.getElementById('dev-pix-qr-placeholder-attendee');
                        const devDisplay = document.getElementById('dev-pix-key-display-attendee');

                        if (devDisplay) {
                            devDisplay.textContent = devKey ? devKey : 'Chave PIX não informada';
                        }

                        if (config.devPixQrCodeUrl) {
                            if (devQrImg) {
                                devQrImg.src = config.devPixQrCodeUrl;
                                devQrImg.classList.remove('hidden');
                            }
                            if (devQrPlaceholder) devQrPlaceholder.classList.add('hidden');
                        } else if (devKey) {
                            QRCode.toDataURL(devKey, {
                                width: 250, margin: 2, color: { dark: '#059669', light: '#ffffff' }
                            }).then(url => {
                                if (devQrImg) {
                                    devQrImg.src = url;
                                    devQrImg.classList.remove('hidden');
                                }
                                if (devQrPlaceholder) devQrPlaceholder.classList.add('hidden');
                            }).catch(err => {
                                console.error('Erro ao gerar QR Code Dev:', err);
                                if (devQrPlaceholder) {
                                    devQrPlaceholder.textContent = 'Erro ao gerar QR Code';
                                    devQrPlaceholder.classList.remove('hidden');
                                }
                            });
                        } else {
                            if (devQrImg) devQrImg.classList.add('hidden');
                            if (devQrPlaceholder) {
                                devQrPlaceholder.textContent = 'Pix não configurado';
                                devQrPlaceholder.classList.remove('hidden');
                            }
                        }
                    }


                    const shoutBingoBtn = document.getElementById('attendee-shout-bingo-btn') as HTMLButtonElement;
                    if (shoutBingoBtn) {
                        const titleText = config.bingoTitle === 'AJUDE' ? '🚨 AJUDE!' : '🚨 BINGO!';
                        const currentText = shoutBingoBtn.textContent?.trim() || '';
                        if (currentText !== titleText && !currentText.includes('BATI') && !currentText.includes('ENVIAD')) {
                            shoutBingoBtn.innerHTML = titleText;
                        }
                    }

                    const labelsStr = JSON.stringify(state.appLabels || {});
                    if (lastLabelsStr !== labelsStr) {
                        lastLabelsStr = labelsStr;
                        const labels = state.appLabels || { prize1Label: '1º Prêmio', prize2Label: '2º Prêmio', prize3Label: '3º Prêmio' };
                        if (labels.supportButton) {
                            const btnText = document.getElementById('donate-btn-text');
                            if (btnText) btnText.textContent = labels.supportButton;
                        }
                        if (labels.donationModalTitle) {
                            const mTitle = document.getElementById('donation-modal-title');
                            if (mTitle) mTitle.textContent = labels.donationModalTitle;
                        }
                        if (labels.donationModalDescription) {
                            const mDesc = document.getElementById('donation-modal-desc');
                            if (mDesc) mDesc.textContent = labels.donationModalDescription;
                        }
                        if (labels.donationModalPaypalLabel) {
                            const pLabel = document.getElementById('donation-modal-paypal-label');
                            if (pLabel) pLabel.textContent = labels.donationModalPaypalLabel;
                        }
                        if (labels.donationModalPixLabel) {
                            const pixLabel = document.getElementById('donation-modal-pix-label');
                            if (pixLabel) pixLabel.textContent = labels.donationModalPixLabel;
                        }
                        if (labels.donationModalCopyButton) {
                            const copyBtn = document.getElementById('copy-pix-btn-attendee');
                            if (copyBtn && !copyBtn.textContent?.includes('Copiado')) copyBtn.textContent = labels.donationModalCopyButton;
                        }
                    }

                    const winnersStr = JSON.stringify(game ? game.winners : []);
                    if (lastWinnersStr !== winnersStr) {
                        lastWinnersStr = winnersStr;
                        updateWinnersList(state.gamesData);
                    }





                    // Handle Round / Bingo timestamps
                    const roundTsStr = state.latestRoundTimestamp + '-' + state.latestBingoTimestamp;
                    if (lastRoundStatusStr !== roundTsStr) {
                        lastRoundStatusStr = roundTsStr;
                        
                        if (isInitialLoad || justRestoredConnection) {
                            lastRoundTs = state.latestRoundTimestamp || 0;
                            lastBingoTs = state.latestBingoTimestamp || 0;
                            (window as any).lastDrawnPrizeCount = (state.drawnPrizeNumbers || []).length;
                            isInitialLoad = false;
                        }

                        const isNewBingo = state.latestBingoTimestamp && state.latestBingoTimestamp !== lastBingoTs;
                        if (state.latestRoundTimestamp && state.latestRoundTimestamp !== lastRoundTs) {
                            const showNovaRodada = () => {
                                const customLogo = config.customLogoBase64 || config.customLogo;
                                if (customLogo) {
                                    overlayIconEl.innerHTML = `<img src="${safeImageSrc(customLogo)}" alt="Logo" class="h-24 w-auto object-contain drop-shadow-md" />`;
                                } else {
                                    overlayIconEl.textContent = "🎯";
                                }
                                overlayTitleEl.textContent = "Nova Rodada";
                                overlayMsgEl.textContent = game ? (game.name || `Rodada ${eventData.activeGameNumber}`) : `Rodada ${eventData.activeGameNumber}`;
                                overlayMsgEl.style.fontSize = ""; // reset
                                overlayMsgEl.style.color = ""; // reset
                                overlayEl.classList.remove("hidden");
                                overlayEl.classList.add("flex");
                                setTimeout(() => {
                                    overlayEl.classList.add("hidden");
                                    overlayEl.classList.remove("flex");
                                }, 3000);
                            };
                               
                            if (isNewBingo) {
                                // Delay Nova Rodada until BINGO modal finishes
                                setTimeout(showNovaRodada, 4000);
                            } else {
                                showNovaRodada();
                            }
                        }
                        lastRoundTs = state.latestRoundTimestamp || 0;

                        if (state.latestBingoTimestamp && state.latestBingoTimestamp !== lastBingoTs) {
                            if (typeof confetti === 'function') {
                                const duration = 4 * 1000;
                                const animationEnd = Date.now() + duration;
                                const defaults = { startVelocity: 30, spread: 360, ticks: 60, zIndex: 60 };
                                const interval: any = setInterval(function() {
                                    const timeLeft = animationEnd - Date.now();
                                    if (timeLeft <= 0) return clearInterval(interval);
                                    const particleCount = 50 * (timeLeft / duration);
                                    confetti(Object.assign({}, defaults, { particleCount, origin: { x: Math.random(), y: Math.random() - 0.2 } }));
                                }, 250);
                            }
                               
                            let lastWinner = null;
                            if (state.gamesData) {
                                const allWinners = Object.values(state.gamesData).flatMap((g: any) => g.winners || []);
                                if (allWinners.length > 0) {
                                    allWinners.sort((a, b) => a.id - b.id);
                                    lastWinner = allWinners[allWinners.length - 1];
                                }
                            }

                            if (lastWinner) {
                                bingoOverlayMsgEl.innerHTML = `<span class="text-3xl font-black text-slate-800 dark:text-white">${escapeHtml(lastWinner.name)}</span><br/><span class="text-2xl text-yellow-500 dark:text-yellow-400 font-bold mt-3 block">${escapeHtml(lastWinner.prize)}</span>`;
                                bingoOverlayEl.classList.remove("hidden");
                                bingoOverlayEl.classList.add("flex");
                                setTimeout(() => {
                                    bingoOverlayEl.classList.add("hidden");
                                    bingoOverlayEl.classList.remove("flex");
                                }, 4000);
                            }
                        }
                        lastBingoTs = state.latestBingoTimestamp || 0;
                    }

                    // Handle Pending Number
                    let pendingStr = JSON.stringify({ pending: state.pendingNumber, color: game ? game.color : '' });
                    if ((window as any).lastPendingStr !== pendingStr) {
                        (window as any).lastPendingStr = pendingStr;
                        const pendingOverlay = document.getElementById('attendee-pending-overlay')!;
                        const pendingMsg = document.getElementById('pending-overlay-msg')!;
                        if (state.pendingNumber) {
                            const letter = getLetterForNumber(state.pendingNumber);
                            pendingMsg.innerHTML = `<span class="text-4xl block mb-2">${letter}</span><span>${state.pendingNumber}</span>`;
                            if (game && game.color) {
                                pendingMsg.style.color = game.color;
                            } else {
                                pendingMsg.style.color = '';
                            }
                            pendingOverlay.classList.remove('hidden');
                            pendingOverlay.classList.add('flex');

                            // Fechamento automático padrão em 3 segundos
                            if ((window as any)._pendingOverlayTimeout) {
                                clearTimeout((window as any)._pendingOverlayTimeout);
                            }
                            (window as any)._pendingOverlayTimeout = setTimeout(() => {
                                pendingOverlay.classList.add('hidden');
                                pendingOverlay.classList.remove('flex');
                            }, 3000);
                        } else {
                            if ((window as any)._pendingOverlayTimeout) {
                                clearTimeout((window as any)._pendingOverlayTimeout);
                            }
                            pendingOverlay.classList.add('hidden');
                            pendingOverlay.classList.remove('flex');
                        }
                    }

                    // Drawn Cartelas
                    const drawnPrizes = state.drawnPrizeNumbers || [];
                    if (drawnPrizes.length > ((window as any).lastDrawnPrizeCount || 0)) {
                        (window as any).lastDrawnPrizeCount = drawnPrizes.length;
                        
                        const newlyDrawn = drawnPrizes[drawnPrizes.length - 1];
                        
                        const overlayIconEl = document.getElementById('overlay-icon')!;
                        const overlayTitleEl = document.getElementById('overlay-title')!;
                        const overlayMsgEl = document.getElementById('overlay-msg')!;
                        const overlayEl = document.getElementById('attendee-overlay')!;
                        
                        if ((window as any)._raffleDelayTimeout) clearTimeout((window as any)._raffleDelayTimeout);
                        
                        (window as any)._raffleDelayTimeout = setTimeout(() => {
                            overlayIconEl.textContent = "🎁";
                            overlayTitleEl.textContent = "Cartela Sorteada!";
                            overlayMsgEl.textContent = "Nº " + newlyDrawn;
                            
                            // Increase font size for emphasis
                            overlayMsgEl.style.fontSize = "4rem";
                            overlayMsgEl.style.color = "#f59e0b"; // amber-500
                            
                            overlayEl.classList.remove("hidden");
                            overlayEl.classList.add("flex");
                            
                            if ((window as any)._raffleTimeout) clearTimeout((window as any)._raffleTimeout);
                            (window as any)._raffleTimeout = setTimeout(() => {
                                if (overlayIconEl.textContent === "🎁") {
                                    overlayEl.classList.add("hidden");
                                    overlayEl.classList.remove("flex");
                                    overlayMsgEl.style.fontSize = ""; // reset
                                    overlayMsgEl.style.color = ""; // reset
                                }
                            }, 3000); // Exibição padrão de 3 segundos
                        }, 2000);
                    }

                    let verifyStr = JSON.stringify(state.isVerifying || false);
                    if ((window as any).lastVerifyStr !== verifyStr) {
                        (window as any).lastVerifyStr = verifyStr;
                        isVerifyingState = state.isVerifying || false;
                        if (isVerifyingState) {
                            overlayIconEl.textContent = "🔍";
                            overlayTitleEl.textContent = "Aguardando conferência...";
                            overlayMsgEl.textContent = "Verificando as cartelas chamadas";
                            overlayMsgEl.style.fontSize = ""; // reset
                            overlayMsgEl.style.color = ""; // reset
                            overlayEl.classList.remove("hidden");
                            overlayEl.classList.add("flex");
                        } else if (!isVerifyingState && overlayIconEl.textContent === "🔍") {
                            overlayEl.classList.add("hidden");
                            overlayEl.classList.remove("flex");
                        }
                    }
                       
                    if (eventData.appName && appNameEl.textContent !== eventData.appName) {
                        appNameEl.textContent = eventData.appName;
                        appNameEl.classList.remove('hidden');
                    }
                       
                    // Auction
                    const auctionStr = JSON.stringify({
                        bid: config.auctionBid,
                        item: config.auctionItemName,
                        winner: config.auctionWinnerName
                    });
                    if (lastAuctionStr !== auctionStr) {
                        lastAuctionStr = auctionStr;
                        const currentBid = parseInt(config.auctionBid || '0', 10);
                        if (currentBid > 0) {
                            attendeeAuctionCard.classList.remove('hidden');
                            attendeeAuctionCard.classList.add('flex');
                            attendeeAuctionItem.textContent = config.auctionItemName || 'Item em Leilão';
                            const newBidText = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(currentBid);
                            if (attendeeAuctionBid.textContent !== newBidText) {
                                attendeeAuctionBid.textContent = newBidText;
                                attendeeAuctionBid.classList.add('text-green-400', 'scale-125');
                                setTimeout(() => {
                                    attendeeAuctionBid.classList.remove('text-green-400', 'scale-125');
                                }, 300);
                            }
                        } else {
                            attendeeAuctionCard.classList.add('hidden');
                            attendeeAuctionCard.classList.remove('flex');
                        }
                    }

                    let logoStr = config.customLogoBase64 || config.customLogo || '';
                    if ((window as any).lastLogoStr !== logoStr) {
                        (window as any).lastLogoStr = logoStr;
                        if (logoStr) {
                            logoEl.src = logoStr;
                            logoEl.classList.remove('hidden');
                        } else {
                            logoEl.src = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIj4KICAgIDxkZWZzPgogICAgICAgIDwhLS0gQmFja2dyb3VuZCBHcmFkaWVudCAtLT4KICAgICAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImJnR3JhZCIgeDE9IjAlIiB5MT0iMCUiIHgyPSIxMDAlIiB5Mj0iMTAwJSI+CiAgICAgICAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMxZTFiNGIiLz4KICAgICAgICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiMzMTJlODEiLz4KICAgICAgICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDMzOGNhIi8+CiAgICAgICAgPC9saW5lYXJHcmFkaWVudD4KICAgICAgICAKICAgICAgICA8IS0tIEdvbGRlbiBUZXh0IEdyYWRpZW50IC0tPgogICAgICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iZ29sZEdyYWQiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMCUiIHkyPSIxMDAlIj4KICAgICAgICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZlZjA4YSIvPgogICAgICAgICAgICA8c3RvcCBvZmZzZXQ9IjQwJSIgc3RvcC1jb2xvcj0iI2ZiYmYyNCIvPgogICAgICAgICAgICA8c3RvcCBvZmZzZXQ9IjYwJSIgc3RvcC1jb2xvcj0iI2Q5NzcwNiIvPgogICAgICAgICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiNDUzMDkiLz4KICAgICAgICA8L2xpbmVhckdyYWRpZW50PgoKICAgICAgICA8bGluZWFyR3JhZGllbnQgaWQ9InJlZEdyYWQiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICAgICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZWY0NDQ0Ii8+CiAgICAgICAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzk5MWIxYiIvPgogICAgICAgIDwvbGluZWFyR3JhZGllbnQ+CgogICAgICAgIDwhLS0gRHJvcCBTaGFkb3dzIC0tPgogICAgICAgIDxmaWx0ZXIgaWQ9ImRyb3BTaGFkb3ciIHg9Ii0yMCUiIHk9Ii0yMCUiIHdpZHRoPSIxNDAlIiBoZWlnaHQ9IjE0MCUiPgogICAgICAgICAgICA8ZmVEcm9wU2hhZG93IGR4PSIwIiBkeT0iMTIiIHN0ZERldmlhdGlvbj0iMTAiIGZsb29kLW9wYWNpdHk9IjAuOCIgZmxvb2QtY29sb3I9IiMwMDAiLz4KICAgICAgICA8L2ZpbHRlcj4KICAgICAgICA8ZmlsdGVyIGlkPSJnbG93IiB4PSItNTAlIiB5PSItNTAlIiB3aWR0aD0iMjAwJSIgaGVpZ2h0PSIyMDAlIj4KICAgICAgICAgICAgPGZlR2F1c3NpYW5CbHVyIHN0ZERldmlhdGlvbj0iOCIgcmVzdWx0PSJibHVyIi8+CiAgICAgICAgICAgIDxmZU1lcmdlPgogICAgICAgICAgICAgICAgPGZlTWVyZ2VOb2RlIGluPSJibHVyIi8+CiAgICAgICAgICAgICAgICA8ZmVNZXJnZU5vZGUgaW49IlNvdXJjZUdyYXBoaWMiLz4KICAgICAgICAgICAgPC9mZU1lcmdlPgogICAgICAgIDwvZmlsdGVyPgogICAgICAgIDxmaWx0ZXIgaWQ9InRleHRHbG93IiB4PSItNTAlIiB5PSItNTAlIiB3aWR0aD0iMjAwJSIgaGVpZ2h0PSIyMDAlIj4KICAgICAgICAgICAgPGZlRHJvcFNoYWRvdyBkeD0iMCIgZHk9IjgiIHN0ZERldmlhdGlvbj0iNiIgZmxvb2Qtb3BhY2l0eT0iMC45IiBmbG9vZC1jb2xvcj0iIzAwMCIvPgogICAgICAgIDwvZmlsdGVyPgogICAgPC9kZWZzPgoKICAgIDwhLS0gQmFja2dyb3VuZCBCYXNlIC0tPgogICAgPHJlY3Qgd2lkdGg9IjUxMiIgaGVpZ2h0PSI1MTIiIHJ4PSIxMDAiIGZpbGw9InVybCgjYmdHcmFkKSIgZmlsdGVyPSJ1cmwoI2Ryb3BTaGFkb3cpIi8+CiAgICAKICAgIDwhLS0gRGVjb3JhdGl2ZSBPdXRsaW5lIC0tPgogICAgPHJlY3Qgd2lkdGg9IjQ3MiIgaGVpZ2h0PSI0NzIiIHg9IjIwIiB5PSIyMCIgcng9IjgwIiBmaWxsPSJub25lIiBzdHJva2U9InVybCgjZ29sZEdyYWQpIiBzdHJva2Utd2lkdGg9IjgiIHN0cm9rZS1kYXNoYXJyYXk9IjIwIDEwIiBvcGFjaXR5PSIwLjYiLz4KCiAgICA8IS0tIExpZ2h0IFJheXMgLyBTdGFyYnVyc3QgLS0+CiAgICA8ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSgyNTYsIDIyMCkiPgogICAgICAgIDxwYXRoIGQ9Ik0wIC0xNTAgTDEwIDAgTDAgMTUwIEwtMTAgMCBaIiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjEiIHRyYW5zZm9ybT0icm90YXRlKDApIi8+CiAgICAgICAgPHBhdGggZD0iTTAgLTE1MCBMMTAgMCBMMCAxNTAgTC0xMCAwIFoiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuMSIgdHJhbnNmb3JtPSJyb3RhdGUoNDUpIi8+CiAgICAgICAgPHBhdGggZD0iTTAgLTE1MCBMMTAgMCBMMCAxNTAgTC0xMCAwIFoiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuMSIgdHJhbnNmb3JtPSJyb3RhdGUoOTApIi8+CiAgICAgICAgPHBhdGggZD0iTTAgLTE1MCBMMTAgMCBMMCAxNTAgTC0xMCAwIFoiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuMSIgdHJhbnNmb3JtPSJyb3RhdGUoMTM1KSIvPgogICAgPC9nPgoKICAgIDwhLS0gQ2VudGVyIEJpbmdvIEJhbGwgLS0+CiAgICA8Y2lyY2xlIGN4PSIyNTYiIGN5PSIyMjAiIHI9IjEzMCIgZmlsbD0idXJsKCNyZWRHcmFkKSIgZmlsdGVyPSJ1cmwoI2Ryb3BTaGFkb3cpIi8+CiAgICAKICAgIDwhLS0gQmFsbCBJbm5lciBoaWdobGlnaHQgLS0+CiAgICA8Y2lyY2xlIGN4PSIyNTYiIGN5PSIyMjAiIHI9IjEzMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjQiIG9wYWNpdHk9IjAuMyIvPgogICAgCiAgICA8IS0tIFdoaXRlIENpcmNsZSBjZW50ZXIgLS0+CiAgICA8Y2lyY2xlIGN4PSIyNTYiIGN5PSIyMjAiIHI9IjgwIiBmaWxsPSIjZmZmZmZmIiBmaWx0ZXI9InVybCgjZHJvcFNoYWRvdykiLz4KICAgIAogICAgPCEtLSBTdGFyIERldGFpbHMgb24gdGhlIGJhbGwgLS0+CiAgICA8cGF0aCBkPSJNIDE3MCAxNTAgTCAxODAgMTcwIEwgMjAwIDE3MCBMIDE4MCAxODUgTCAxODUgMjA1IEwgMTcwIDE5MCBMIDE1NSAyMDUgTCAxNjAgMTg1IEwgMTQwIDE3MCBMIDE2MCAxNzAgWiIgZmlsbD0idXJsKCNnb2xkR3JhZCkiIC8+CiAgICA8cGF0aCBkPSJNIDM0MCAxNTAgTCAzNTAgMTcwIEwgMzcwIDE3MCBMIDM1MCAxODUgTCAzNTUgMjA1IEwgMzQwIDE5MCBMIDMyNSAyMDUgTCAzMzAgMTg1IEwgMzEwIDE3MCBMIDMzMCAxNzAgWiIgZmlsbD0idXJsKCNnb2xkR3JhZCkiIC8+CgogICAgPCEtLSltIGJpZyBOdW1iZXIgb3IgQiAtLT4KICAgIDx0ZXh0IHg9IjI1NiIgeT0iMjcwIiBmb250LWZhbWlseT0iJ0ltcGFjdCcsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTQwIiBmb250LXdlaWdodD0iOTAwIiBmaWxsPSIjYjkxYzFjIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LXN0eWxlPSJpdGFsaWMiPkI8L3RleHQ+CgogICAgPCEtLSBCSU5HTyBUZXh0IC0tPgogICAgPHRleHQgeD0iMjU2IiB5PSI0NDAiIGZvbnQtZmFtaWx5PSInQXJpYWwgQmxhY2snLCBJbXBhY3QsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iODUiIGZvbnQtd2VpZ2h0PSI5MDAiIGZvbnQtc3R5bGU9Iml0YWxpYyIgZmlsbD0idXJsKCNnb2xkR3JhZCkiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZpbHRlcj0idXJsKCN0ZXh0R2xvdykiIHN0cm9rZT0iIzc4MzUwZiIgc3Ryb2tlLXdpZHRoPSI0IiBsZXR0ZXItc3BhY2luZz0iNCI+QklOR088L3RleHQ+CiAgICAKICAgIDwhLS0gU0hPVyBUZXh0IC0tPgogICAgPHRleHQgeD0iMjU2IiB5PSI0OTAiIGZvbnQtZmFtaWx5PSInQXJpYWwgQmxhY2snLCBJbXBhY3QsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNDUiIGZvbnQtd2VpZ2h0PSI5MDAiIGZvbnQtc3R5bGU9Iml0YWxpYyIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZmlsdGVyPSJ1cmwoI3RleHRHbG93KSIgbGV0dGVyLXNwYWNpbmc9IjEyIj5TSE9XPC90ZXh0PgoKPC9zdmc+';
                            logoEl.classList.remove('hidden');
                        }
                    }
                       
                    let gameTitleStr = game ? game.name || `Rodada ${eventData.activeGameNumber}` : '';
                    if ((window as any).lastGameTitleStr !== gameTitleStr) {
                        (window as any).lastGameTitleStr = gameTitleStr;
                        gameNameEl.textContent = gameTitleStr;
                    }
                       
                    // Exibir Prêmios
                    let prizesStr = JSON.stringify({ winners: game ? game.winners : [], prizes: game ? game.prizes : {} });
                    if ((window as any).lastPrizesStr !== prizesStr) {
                        (window as any).lastPrizesStr = prizesStr;
                        const prizeParts = [];
                        const wonPrize1 = game && game.winners && game.winners.some((w: any) => w.bingoType === 'prize1');
                        const wonPrize2 = game && game.winners && game.winners.some((w: any) => w.bingoType === 'prize2');
                        const wonPrize3 = game && game.winners && game.winners.some((w: any) => w.bingoType === 'prize3');

                        const labels = state.appLabels || { prize1Label: '1º Prêmio', prize2Label: '2º Prêmio', prize3Label: '3º Prêmio' };
                        if (game && game.prizes?.prize1) prizeParts.push(`<span class="opacity-70">${escapeHtml(labels.prize1Label)}:</span> <span class="${wonPrize1 ? 'line-through opacity-50' : ''}">${escapeHtml(game.prizes.prize1)}</span>`);
                        if (game && game.prizes?.prize2) prizeParts.push(`<span class="opacity-70">${escapeHtml(labels.prize2Label)}:</span> <span class="${wonPrize2 ? 'line-through opacity-50' : ''}">${escapeHtml(game.prizes.prize2)}</span>`);
                        if (game && game.prizes?.prize3) prizeParts.push(`<span class="opacity-70">${escapeHtml(labels.prize3Label)}:</span> <span class="${wonPrize3 ? 'line-through opacity-50' : ''}">${escapeHtml(game.prizes.prize3)}</span>`);
                        
                        if (prizeParts.length > 0) {
                            prizesEl.innerHTML = prizeParts.join(' &nbsp;|&nbsp; ');
                            prizesEl.classList.remove('hidden');
                        } else {
                            prizesEl.classList.add('hidden');
                        }
                    }

                    // Called Numbers and Grid logic
                    const rawCalledNumbers: number[] = game ? (game.calledNumbers || []) : [];
                    const pendingNum = state.pendingNumber;
                    const calledNumbers: number[] = [...rawCalledNumbers];
                    if (pendingNum && typeof pendingNum === 'number' && !calledNumbers.includes(pendingNum)) {
                        calledNumbers.push(pendingNum);
                    }

                    const numbersStr = JSON.stringify({ 
                        called: calledNumbers, 
                        pending: state.pendingNumber, 
                        letters: config.bingoTitle, 
                        color: game ? game.color : '#38bdf8', 
                        verified: game ? game.verifiedWinningCards : [] 
                    });
                    if (lastNumbersStr !== numbersStr) {
                        lastNumbersStr = numbersStr;

                        const activeColor = game ? (game.color || '#38bdf8') : '#38bdf8';
                        const activeColorLight = isLightColor(activeColor);
                           
                        lastTitleEl.style.color = activeColor;
                        recentTitleEl.style.color = activeColor;
                        lastCardEl.style.borderColor = activeColor;
                        lastNumberBallEl.style.borderColor = activeColor;
                           
                        const newLetters = config.bingoTitle === 'AJUDE' ? ['A', 'J', 'U', 'D', 'E'] : ['B', 'I', 'N', 'G', 'O'];
                        if (currentConfigLetters.join('') !== newLetters.join('')) {
                            currentConfigLetters = newLetters;
                            renderedLetters = []; // force re-render
                            renderBoardRows(currentConfigLetters, activeColor);
                        } else {
                            currentConfigLetters.forEach((_, idx) => {
                                const l = document.getElementById(`attendee-letter-${idx}`);
                                if (l) l.style.color = activeColor;
                            });
                        }
                           
                        const isNewNumber = calledNumbers.length > previousDrawnCount || (pendingNum && (window as any)._lastPendingNum !== pendingNum);
                        previousDrawnCount = calledNumbers.length;
                        (window as any)._lastPendingNum = pendingNum;
                           
                        // Atualizar Último Sorteado
                        const hasWinners = game && game.winners && game.winners.length > 0;
                        const lastWinner = hasWinners ? game.winners[game.winners.length - 1] : null;
                        const hasVerifiedCards = game && game.verifiedWinningCards && game.verifiedWinningCards.length > 0;
                        const lastVerifiedCard = hasVerifiedCards ? game.verifiedWinningCards[game.verifiedWinningCards.length - 1] : null;

                        if (lastVerifiedCard && (lastVerifiedCard.drawnCount || calledNumbers.length) >= calledNumbers.length) {
                            lastNumberEl.textContent = lastVerifiedCard.series.toString();
                            lastNumberEl.style.color = activeColor;
                            if (lastTitleEl) lastTitleEl.textContent = "Cartela Bateu!";
                            lastNumberBallEl.style.boxShadow = `0 0 30px ${activeColor}80`;
                            
                            if (isNewNumber || (window as any)._lastVerifiedSeries !== lastVerifiedCard.series) {
                                (window as any)._lastVerifiedSeries = lastVerifiedCard.series;
                                lastNumberBallEl.classList.remove('animate-bounce-in');
                                void lastNumberBallEl.offsetWidth; // trigger reflow
                                lastNumberBallEl.classList.add('animate-bounce-in');
                            }
                        } else if (calledNumbers.length > 0) {
                            const last = calledNumbers[calledNumbers.length - 1];
                            lastNumberEl.textContent = last.toString();
                            lastNumberEl.style.color = activeColor;
                            if (lastTitleEl) lastTitleEl.textContent = "Último Sorteado";
                               
                            // Fazer o bola acender
                            lastNumberBallEl.style.boxShadow = `0 0 30px ${activeColor}80`;
                               
                            if (isNewNumber) {
                                lastNumberBallEl.classList.remove('animate-bounce-in');
                                void lastNumberBallEl.offsetWidth; // trigger reflow
                                lastNumberBallEl.classList.add('animate-bounce-in');
                            }
                        } else if (lastWinner && lastWinner.cartela) {
                            lastNumberEl.textContent = lastWinner.cartela.toString();
                            lastNumberEl.style.color = activeColor;
                            if (lastTitleEl) lastTitleEl.textContent = "Cartela Sorteada";
                            lastNumberBallEl.style.boxShadow = `0 0 30px ${activeColor}80`;
                        } else {
                            lastNumberEl.textContent = '- -';
                            lastNumberEl.style.color = 'white';
                            if (lastTitleEl) lastTitleEl.textContent = "Último Sorteado";
                            lastNumberBallEl.style.boxShadow = 'none';
                        }
                           
                        // Atualizar Últimos 3 Sorteados
                        recentNumbersEl.innerHTML = '';
                        if (calledNumbers.length > 0) {
                            const last3 = calledNumbers.slice(-4, -1).reverse();
                            if (last3.length > 0) {
                                last3.forEach((num, idx) => {
                                    const pill = document.createElement('div');
                                    // Se for o primeiro da lista de recentes (o que acabou de ser substituído) e houver novo sorteio, anima ele também
                                    const animateClass = (idx === 0 && isNewNumber) ? 'animate-bounce-in' : '';
                                       
                                    pill.className = `w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-brand-bg text-slate-800 dark:text-white border-2 flex items-center justify-center font-black text-lg shadow-sm ${animateClass} relative overflow-hidden`;
                                    pill.style.borderColor = activeColor;
                                       
                                    // Brilho de bola
                                    const glare = document.createElement('div');
                                    glare.className = 'absolute inset-0 rounded-full opacity-30 bg-gradient-to-br from-white/50 to-transparent mix-blend-overlay';
                                    pill.appendChild(glare);
                                       
                                    const numSpan = document.createElement('span');
                                    numSpan.className = 'z-10 relative';
                                    numSpan.textContent = num.toString();
                                    pill.appendChild(numSpan);
                                       
                                    recentNumbersEl.appendChild(pill);
                                });
                            } else {
                                recentNumbersEl.innerHTML = '<span class="text-slate-400 font-bold text-xs sm:text-sm animate-pulse">⏳ Aguardando Início do Sorteio...</span>';
                            }
                        } else {
                            recentNumbersEl.innerHTML = '<span class="text-slate-400 font-bold text-xs sm:text-sm animate-pulse">⏳ Aguardando Início do Sorteio...</span>';
                        }
                           
                        const lettersRange = newLetters.join('') === 'AJUDE' ? [
                            { letter: 'A', min: 1, max: 15 },
                            { letter: 'J', min: 16, max: 30 },
                            { letter: 'U', min: 31, max: 45 },
                            { letter: 'D', min: 46, max: 60 },
                            { letter: 'E', min: 61, max: 75 }
                        ] : [
                            { letter: 'B', min: 1, max: 15 },
                            { letter: 'I', min: 16, max: 30 },
                            { letter: 'N', min: 31, max: 45 },
                            { letter: 'G', min: 46, max: 60 },
                            { letter: 'O', min: 61, max: 75 }
                        ];


                        
                        document.querySelectorAll('[id^="attendee-row-"]').forEach(row => {
                            const nums = row.querySelectorAll('div');
                            nums.forEach(num => num.remove());
                        });
                        
                        calledNumbers.forEach((num: number, index: number) => {
                            const isLastNum = calledNumbers.length > 0 && num === calledNumbers[calledNumbers.length - 1];
                            const animNew = (isLastNum && isNewNumber);
                            
                            let targetIdx = 0;
                            lettersRange.forEach((rng, idx) => {
                                if (num >= rng.min && num <= rng.max) {
                                    targetIdx = idx;
                                }
                            });
                            
                            const row = document.getElementById(`attendee-row-${targetIdx}`);
                            if (row) {
                                const isLast = index === calledNumbers.length - 1;
                                const numDiv = document.createElement('div');
                                
                                const animClass = (isLast && animNew) ? 'animate-bounce-in' : '';
                                numDiv.className = `w-7 h-7 sm:w-9 sm:h-9 rounded-full flex items-center justify-center font-black text-xs sm:text-sm transition-all duration-300 relative overflow-hidden ${animClass} ${isLast ? 'scale-[1.15] shadow-lg z-10' : 'bg-slate-200 dark:bg-brand-border text-slate-800 dark:text-slate-100 font-bold border border-slate-300 dark:border-slate-700/60 shadow-sm'}`;
                                
                                if (isLast) {
                                    numDiv.style.backgroundColor = activeColor;
                                    numDiv.style.color = activeColorLight ? '#060a16' : 'white';
                                    numDiv.style.boxShadow = `0 0 12px ${activeColor}`;
                                    
                                    // Brilho de bola no last (grid)
                                    const glare = document.createElement('div');
                                    glare.className = 'absolute inset-0 rounded-full opacity-40 bg-gradient-to-br from-white/60 to-transparent mix-blend-overlay pointer-events-none';
                                    numDiv.appendChild(glare);
                                } else {
                                    numDiv.style.backgroundColor = '';
                                    numDiv.style.color = '';
                                    numDiv.style.boxShadow = '';
                                }
                                
                                const numSpan = document.createElement('span');
                                numSpan.className = 'z-10 relative';
                                numSpan.textContent = num.toString();
                                numDiv.appendChild(numSpan);
                                
                                row.appendChild(numDiv);
                            }
                        });
                    }

                    const lastNum = calledNumbers.length > 0 ? calledNumbers[calledNumbers.length - 1] : null;
                    updateSponsorsDisplay(config, lastNum);
                } catch (e) {
                    console.error("Erro ao analisar estado do painel", e);
                }
            }
        }

    // Inicializa a escuta em tempo real do evento com reconexao automatica
    setupSnapshotListener();
}

// Offline / Online detection
const attendeeOfflineModal = document.getElementById('attendee-offline-modal');
const attendeeOnlineModal = document.getElementById('attendee-online-modal');
let justRestoredConnection = false;

window.addEventListener('offline', () => {
    if (attendeeOfflineModal) {
        attendeeOfflineModal.classList.remove('hidden');
        attendeeOfflineModal.classList.add('flex');
    }
});
window.addEventListener('online', () => {
    if (attendeeOfflineModal) {
        attendeeOfflineModal.classList.add('hidden');
        attendeeOfflineModal.classList.remove('flex');
    }
    justRestoredConnection = true;
    if (attendeeOnlineModal) {
        attendeeOnlineModal.classList.remove('hidden');
        attendeeOnlineModal.classList.add('flex');
        setTimeout(() => {
            attendeeOnlineModal.classList.add('hidden');
            attendeeOnlineModal.classList.remove('flex');
            justRestoredConnection = false;
        }, 3000);
    } else {
        setTimeout(() => { justRestoredConnection = false; }, 3000);
    }
});


// Winners Modal Logic
const winnersBtn = document.getElementById('show-winners-attendee-btn');
const winnersModal = document.getElementById('attendee-winners-modal');
const closeWinnersBtn = document.getElementById('close-winners-attendee-btn');
const winnersContainer = document.getElementById('attendee-winners-container');

if (winnersBtn && winnersModal && closeWinnersBtn) {
    winnersBtn.addEventListener('click', () => {
        winnersModal.classList.remove('hidden');
        winnersModal.classList.add('flex');
    });
    
    closeWinnersBtn.addEventListener('click', () => {
        winnersModal.classList.add('hidden');
        winnersModal.classList.remove('flex');
    });

    winnersModal.addEventListener('click', (e) => {
        if (e.target === winnersModal) {
            winnersModal.classList.add('hidden');
            winnersModal.classList.remove('flex');
        }
    });
}

// Global dismiss for Number, Bingo and General Overlays on click/tap
const attendeePendingOverlay = document.getElementById('attendee-pending-overlay');
if (attendeePendingOverlay) {
    attendeePendingOverlay.addEventListener('click', () => {
        if ((window as any)._pendingOverlayTimeout) {
            clearTimeout((window as any)._pendingOverlayTimeout);
        }
        attendeePendingOverlay.classList.add('hidden');
        attendeePendingOverlay.classList.remove('flex');
    });
}

const attendeeGeneralOverlay = document.getElementById('attendee-overlay');
const closeAttendeeOverlayBtn = document.getElementById('close-attendee-overlay-btn');
if (attendeeGeneralOverlay) {
    attendeeGeneralOverlay.addEventListener('click', (e) => {
        if (e.target === attendeeGeneralOverlay || e.target === closeAttendeeOverlayBtn) {
            if ((window as any)._raffleTimeout) clearTimeout((window as any)._raffleTimeout);
            attendeeGeneralOverlay.classList.add('hidden');
            attendeeGeneralOverlay.classList.remove('flex');
        }
    });
    if (closeAttendeeOverlayBtn) {
        closeAttendeeOverlayBtn.addEventListener('click', () => {
            if ((window as any)._raffleTimeout) clearTimeout((window as any)._raffleTimeout);
            attendeeGeneralOverlay.classList.add('hidden');
            attendeeGeneralOverlay.classList.remove('flex');
        });
    }
}

const attendeeBingoOverlay = document.getElementById('attendee-bingo-overlay');
const closeBingoOverlayBtn = document.getElementById('close-bingo-overlay-btn');
if (attendeeBingoOverlay) {
    attendeeBingoOverlay.addEventListener('click', (e) => {
        if (e.target === attendeeBingoOverlay || e.target === closeBingoOverlayBtn) {
            attendeeBingoOverlay.classList.add('hidden');
            attendeeBingoOverlay.classList.remove('flex');
        }
    });
    if (closeBingoOverlayBtn) {
        closeBingoOverlayBtn.addEventListener('click', () => {
            attendeeBingoOverlay.classList.add('hidden');
            attendeeBingoOverlay.classList.remove('flex');
        });
    }
}

function updateWinnersList(gamesData: any) {
    if (!winnersContainer) return;
    
    const allWinners: any[] = [];
    if (gamesData) {
        Object.values(gamesData).forEach((game: any) => {
            if (game.winners && game.winners.length > 0) {
                allWinners.push(...game.winners);
            }
        });
    }
    
    allWinners.sort((a, b) => b.id - a.id);
    
    if (allWinners.length === 0) {
        winnersContainer.innerHTML = '<p class="text-slate-500 text-center italic mt-4">Nenhum vencedor registrado ainda.</p>';
        return;
    }
    
    winnersContainer.innerHTML = '';
    allWinners.forEach(winnerData => {
        const winnerCard = document.createElement('div');
        winnerCard.className = 'bg-white dark:bg-slate-800 p-3 rounded-lg border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-between';
        
        let prizeText = winnerData.prize;
        if (winnerData.bingoType === 'prize1' || winnerData.bingoType === 'prize2' || winnerData.bingoType === 'prize3') {
             prizeText = `${winnerData.prize} (${winnerData.bingoType === 'prize1' ? '1º' : winnerData.bingoType === 'prize2' ? '2º' : '3º'})`;
        }

        const gameName = (winnerData.gameNumber === 'Brinde' || winnerData.gameNumber === 'Leilão') 
                ? '' 
                : (gamesData[winnerData.gameNumber]?.name || `Rodada ${winnerData.gameNumber}`);
        
        winnerCard.innerHTML = `
            <div>
                 <p class="font-bold text-slate-800 dark:text-white text-lg">${escapeHtml(winnerData.name)}</p>
                 <p class="text-sm font-semibold text-amber-500 dark:text-amber-400">${escapeHtml(prizeText)}</p>
                 <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtml(gameName)}</p>
            </div>
            <div class="text-3xl">🏆</div>
        `;
        winnersContainer.appendChild(winnerCard);
    });
}

// Modal Logic
function initAttendeeModals() {

    // Theme logic
    const themeBtn = document.getElementById('theme-toggle-attendee-btn');
    const loadTheme = () => {
        const storedTheme = localStorage.getItem('attendee-theme');
        let isDark = true;
        if (storedTheme) {
            isDark = storedTheme === 'dark';
        } else {
            isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        
        if (isDark) {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }
    };
    loadTheme();
    
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
        if (!localStorage.getItem('attendee-theme')) {
            if (e.matches) document.documentElement.classList.add('dark');
            else document.documentElement.classList.remove('dark');
        }
    });

    if (themeBtn) {
        themeBtn.addEventListener('click', () => {
            const isDark = document.documentElement.classList.contains('dark');
            if (isDark) {
                document.documentElement.classList.remove('dark');
                localStorage.setItem('attendee-theme', 'light');
            } else {
                document.documentElement.classList.add('dark');
                localStorage.setItem('attendee-theme', 'dark');
            }
        });
    }

    const topDonateBtn = document.getElementById('top-donate-btn-attendee');
    const contentDonateBtn = document.getElementById('content-donate-btn-attendee');
    const footerDonateBtn = document.getElementById('donate-btn-attendee');
    const pixModal = document.getElementById('pix-donation-modal-attendee');
    const closeBtn = document.getElementById('close-donation-btn-attendee');
    const copyPixBtn = document.getElementById('copy-pix-btn-attendee');

    const openPixModal = async () => {
        const currentConfig = (window as any).currentConfig || {};
        const pixKey = currentConfig.pixKey?.trim() || 'paroquiadelutecia@gmail.com';
        const pixQrUrl = currentConfig.pixQrCodeUrl || '';
        const pixTitle = currentConfig.pixTitle || 'Apoie nossa Instituição com PIX';

        const titleEl = document.getElementById('institution-pix-title-attendee');
        if (titleEl) titleEl.textContent = pixTitle;

        const pixDisplay = document.getElementById('pix-key-display-attendee');
        if (pixDisplay) pixDisplay.textContent = `Chave: ${pixKey}`;

        const qrImg = document.getElementById('pix-qr-img-attendee') as HTMLImageElement;
        const placeholder = document.getElementById('pix-qr-placeholder-attendee');

        if (pixQrUrl) {
            if (qrImg) { qrImg.src = pixQrUrl; qrImg.classList.remove('hidden'); }
            if (placeholder) placeholder.classList.add('hidden');
        } else if (pixKey) {
            try {
                const generatedQr = await QRCode.toDataURL(pixKey, {
                    width: 250, margin: 2, color: { dark: '#059669', light: '#ffffff' }
                });
                if (qrImg) { qrImg.src = generatedQr; qrImg.classList.remove('hidden'); }
                if (placeholder) placeholder.classList.add('hidden');
            } catch (e) {
                if (placeholder) {
                    placeholder.textContent = 'Erro ao gerar QR Code';
                    placeholder.classList.remove('hidden');
                }
            }
        }

        if (pixModal) {
            pixModal.classList.remove('hidden');
            pixModal.classList.add('flex');
        }
    };

    const closePixModal = () => {
        if (pixModal) {
            pixModal.classList.add('hidden');
            pixModal.classList.remove('flex');
        }
    };

    if (topDonateBtn) topDonateBtn.addEventListener('click', openPixModal);
    // --- DEV DONATION BUTTON LOGIC ---
    const devDonationModal = document.getElementById('dev-donation-modal-attendee');
    const contentDevDonateBtn = document.getElementById('content-dev-donate-btn-attendee');
    const closeDevDonationBtn = document.getElementById('close-dev-donation-btn-attendee');

    if (contentDevDonateBtn && devDonationModal) {
        contentDevDonateBtn.addEventListener('click', async () => {
            const currentConfig = (window as any).currentConfig || {};
            const devKey = currentConfig.devPixKey?.trim() || '1e8e4af0-4d23-440c-9f3d-b4e527f65911';
            const devQrUrl = currentConfig.devPixQrCodeUrl || '';
            
            // Dev PIX
            const qrImg = document.getElementById('dev-pix-qr-img-attendee') as HTMLImageElement;
            const placeholder = document.getElementById('dev-pix-qr-placeholder-attendee');
            const keyDisplay = document.getElementById('dev-pix-key-display-attendee');
            const copyBtn = document.getElementById('copy-dev-pix-btn-attendee');

            if (devQrUrl) {
                if (qrImg) { qrImg.src = devQrUrl; qrImg.classList.remove('hidden'); }
                if (placeholder) placeholder.classList.add('hidden');
            } else if (devKey) {
                try {
                    const generatedQr = await QRCode.toDataURL(devKey, {
                        width: 250, margin: 2, color: { dark: '#059669', light: '#ffffff' }
                    });
                    if (qrImg) { qrImg.src = generatedQr; qrImg.classList.remove('hidden'); }
                    if (placeholder) placeholder.classList.add('hidden');
                } catch (e) {
                    if (placeholder) {
                        placeholder.textContent = 'Erro ao gerar QR PIX';
                        placeholder.classList.remove('hidden');
                    }
                }
            } else {
                if (qrImg) qrImg.classList.add('hidden');
                if (placeholder) {
                    placeholder.textContent = 'Pix não configurado (Ajuste nas configurações)';
                    placeholder.classList.remove('hidden');
                }
            }

            if (keyDisplay) {
                keyDisplay.textContent = devKey || 'Chave PIX não informada';
            }

            if (copyBtn) {
                copyBtn.onclick = () => {
                    if (devKey) {
                        navigator.clipboard.writeText(devKey);
                        copyBtn.textContent = '✓ Chave PIX Copiada!';
                        setTimeout(() => copyBtn.textContent = '📋 Copiar Chave PIX', 2000);
                    }
                };
            }

            // Dev PayPal
            const paypalLink = currentConfig.paypalLink?.trim() || 'https://www.paypal.com/donate/?hosted_button_id=WJBLF3LV3RZRW';
            const paypalQrImg = document.getElementById('dev-paypal-qr-img-attendee') as HTMLImageElement;
            const paypalPlaceholder = document.getElementById('dev-paypal-qr-placeholder-attendee');
            const paypalLinkBtn = document.getElementById('dev-paypal-link-btn-attendee') as HTMLAnchorElement;

            if (paypalLinkBtn) {
                paypalLinkBtn.href = paypalLink;
            }

            if (paypalLink) {
                try {
                    const generatedPaypalQr = await QRCode.toDataURL(paypalLink, {
                        width: 250, margin: 2, color: { dark: '#0070ba', light: '#ffffff' }
                    });
                    if (paypalQrImg) {
                        paypalQrImg.src = generatedPaypalQr;
                        paypalQrImg.classList.remove('hidden');
                    }
                    if (paypalPlaceholder) paypalPlaceholder.classList.add('hidden');
                } catch (e) {
                    if (paypalPlaceholder) {
                        paypalPlaceholder.textContent = 'Erro ao gerar QR PayPal';
                        paypalPlaceholder.classList.remove('hidden');
                    }
                }
            }

            // Dev Instagram
            const devInstagram = currentConfig.devInstagram?.trim() || '@oalison.rodrigues';
            const devInstagramDisplay = document.getElementById('dev-instagram-display-attendee');
            const devInstagramLinkBtn = document.getElementById('dev-instagram-link-btn-attendee') as HTMLAnchorElement;
            if (devInstagramDisplay) {
                devInstagramDisplay.textContent = `Instagram: ${devInstagram}`;
            }
            if (devInstagramLinkBtn) {
                const cleanHandle = devInstagram.replace(/^@/, '');
                devInstagramLinkBtn.href = `https://www.instagram.com/${cleanHandle}`;
            }

            if (devDonationModal) {
                devDonationModal.onclick = (e) => {
                    if (e.target === devDonationModal) {
                        devDonationModal.classList.add('hidden');
                        devDonationModal.classList.remove('flex');
                    }
                };
            }

            devDonationModal.classList.remove('hidden');
            devDonationModal.classList.add('flex');
        });
    }

    if (closeDevDonationBtn && devDonationModal) {
        closeDevDonationBtn.addEventListener('click', () => {
            devDonationModal.classList.add('hidden');
            devDonationModal.classList.remove('flex');
        });
    }

    if (contentDonateBtn) contentDonateBtn.addEventListener('click', openPixModal);
    if (footerDonateBtn) footerDonateBtn.addEventListener('click', openPixModal);
    if (closeBtn) closeBtn.addEventListener('click', closePixModal);

    if (pixModal) {
        pixModal.addEventListener('click', (e) => {
            if (e.target === pixModal) {
                closePixModal();
            }
        });
    }

    if (copyPixBtn) {
        copyPixBtn.addEventListener('click', () => {
            const pixDisplay = document.getElementById('pix-key-display-attendee');
            let textToCopy = pixDisplay?.textContent?.replace(/^Chave:\s*/, '') || '';
            if (textToCopy && textToCopy !== 'Sem chave PIX cadastrada') {
                navigator.clipboard.writeText(textToCopy).then(() => {
                    const originalText = copyPixBtn.textContent;
                    copyPixBtn.textContent = '✓ Chave PIX Copiada!';
                    copyPixBtn.classList.remove('bg-emerald-600', 'hover:bg-emerald-700');
                    copyPixBtn.classList.add('bg-blue-600');
                    setTimeout(() => {
                        copyPixBtn.textContent = originalText || '📋 Copiar Chave PIX';
                        copyPixBtn.classList.remove('bg-blue-600');
                        copyPixBtn.classList.add('bg-emerald-600', 'hover:bg-emerald-700');
                    }, 2500);
                }).catch(err => {
                    console.error('Erro ao copiar chave PIX:', err);
                });
            }
        });
    }

    const shoutBingoBtn = document.getElementById('attendee-shout-bingo-btn') as HTMLButtonElement;
    const authModal = document.getElementById('attendee-auth-modal');
    const closeAuthBtn = document.getElementById('close-auth-btn');
    const loginGoogleBtn = document.getElementById('login-google-btn');
    const registerAnonBtn = document.getElementById('register-anon-btn');
    const authProvidersSection = document.getElementById('auth-providers-section');
    const cpfSection = document.getElementById('cpf-section');
    const nameInput = document.getElementById('auth-name-input') as HTMLInputElement;
    const cpfInput = document.getElementById('auth-cpf-input') as HTMLInputElement;
    const lgpdCheckbox = document.getElementById('lgpd-consent-checkbox') as HTMLInputElement;
    const confirmAuthBtn = document.getElementById('confirm-auth-btn') as HTMLButtonElement;

    if (closeAuthBtn) {
        closeAuthBtn.addEventListener('click', () => {
            authModal?.classList.add('hidden');
            authModal?.classList.remove('flex');
        });
    }

    if (authModal) {
        authModal.addEventListener('click', (e) => {
            if (e.target === authModal) {
                authModal.classList.add('hidden');
                authModal.classList.remove('flex');
            }
        });
    }

    let attendeeAuthenticated = false;
    // Custom Modal Helpers
function showAttendeeAlert(message: string) {
    const modal = document.getElementById('attendee-alert-modal');
    const msgEl = document.getElementById('attendee-alert-message');
    const okBtn = document.getElementById('attendee-alert-ok-btn');
    
    if (modal && msgEl && okBtn) {
        msgEl.textContent = message;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        
        const close = () => {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            okBtn.removeEventListener('click', close);
            modal.removeEventListener('click', handleBackdrop);
        };
        const handleBackdrop = (e: MouseEvent) => {
            if (e.target === modal) close();
        };
        okBtn.addEventListener('click', close);
        modal.addEventListener('click', handleBackdrop);
    } else {
        alert(message);
    }
}

function showAttendeeConfirm(message: string, onConfirm: () => void) {
    const modal = document.getElementById('attendee-confirm-modal');
    const msgEl = document.getElementById('attendee-confirm-message');
    const okBtn = document.getElementById('attendee-confirm-ok-btn');
    const cancelBtn = document.getElementById('attendee-confirm-cancel-btn');
    
    if (modal && msgEl && okBtn && cancelBtn) {
        msgEl.textContent = message;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        
        const close = () => {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            okBtn.removeEventListener('click', handleOk);
            cancelBtn.removeEventListener('click', close);
            modal.removeEventListener('click', handleBackdrop);
        };
        
        const handleOk = () => {
            close();
            onConfirm();
        };

        const handleBackdrop = (e: MouseEvent) => {
            if (e.target === modal) close();
        };
        
        okBtn.addEventListener('click', handleOk);
        cancelBtn.addEventListener('click', close);
        modal.addEventListener('click', handleBackdrop);
    } else {
        if (confirm(message)) {
            onConfirm();
        }
    }
}

let attendeeUserData: any = null;
document.getElementById('attendee-retry-btn')?.addEventListener('click', () => window.location.reload());
    const logoutBtn = document.getElementById('attendee-logout-btn');
    
    onAuthStateChanged(auth, (user: any) => {
        // Fallback user if authentication is disabled (workaround for admin-restricted-operation)
        user = user || { uid: 'public-attendee-' + getDeviceId(), displayName: 'Público', isAnonymous: true };
        
        if (user && !user.isAnonymous) {
            attendeeAuthenticated = true;
            attendeeUserData = user;
            if (logoutBtn) logoutBtn.classList.remove('hidden');
            
            const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🔔 BATI AJUDE!' : '🔔 BATI BINGO!';
            if (shoutBingoBtn) shoutBingoBtn.innerHTML = currentTitle;
        } else if (user && user.isAnonymous && attendeeAuthenticated) {
            // Keep authenticated if they logged in anonymously (with CPF)
        } else {
            attendeeAuthenticated = false;
            attendeeUserData = null;
            if (logoutBtn) logoutBtn.classList.add('hidden');
            const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🚨 BATI AJUDE!' : '🚨 BINGO!';
            if (shoutBingoBtn) shoutBingoBtn.innerHTML = currentTitle;
        }
    });
    
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            showAttendeeConfirm("Deseja realmente desconectar sua conta? Você precisará entrar novamente para gritar BINGO.", async () => {
                try {
                    await signOut(auth);
                    // await signInAnonymously(auth);
                    showAttendeeAlert("Conta desconectada.");
                } catch (e) {
                    console.error("Erro ao desconectar", e);
                }
            });
        });
    }

    if (shoutBingoBtn) {
        shoutBingoBtn.addEventListener('click', () => {
            if (!attendeeAuthenticated) {
                authModal?.classList.remove('hidden');
                authModal?.classList.add('flex');
            } else {
                showAttendeeConfirm("Você tem certeza que quer gritar BINGO? Evite toques acidentais para não atrapalhar o andamento do jogo.", () => {
                    sendBingoClaim();
                });
            }
        });
    }

    const handleLogin = async (provider: any) => {
        try {
            const result = await signInWithPopup(auth, provider);
            attendeeUserData = result.user;
            
            attendeeAuthenticated = true;
            authModal?.classList.add('hidden');
            authModal?.classList.remove('flex');
            if (logoutBtn) logoutBtn.classList.remove('hidden');
            showAttendeeAlert("Botão habilitado com sucesso!");
            
            const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🔔 BATI AJUDE!' : '🔔 BATI BINGO!';
            shoutBingoBtn.innerHTML = currentTitle;
        } catch (e: any) {
            console.error(e);
            let errorMsg = "Tente novamente.";
            if (e.code === 'auth/operation-not-allowed') {
                errorMsg = "Este método de login não está ativado. O administrador precisa ativar o Google/Facebook no Firebase Console.";
            } else if (e.message) {
                errorMsg = e.message;
            }
            showAttendeeAlert("Erro ao fazer login: " + errorMsg);
        }
    };

    loginGoogleBtn?.addEventListener('click', () => handleLogin(new GoogleAuthProvider()));
    
    registerAnonBtn?.addEventListener('click', () => {
        if (nameInput.value.trim().length > 0 && isValidCPF(cpfInput.value) && lgpdCheckbox.checked) {
            attendeeAuthenticated = true;
            attendeeUserData = {
                uid: 'anon-' + getDeviceId(),
                isAnonymous: true, // We treat it as pseudo-authenticated for UI, real anonymous auth is active
                displayName: nameInput.value.trim(),
                cpf: cpfInput.value
            };
            authModal?.classList.add('hidden');
            authModal?.classList.remove('flex');
            if (logoutBtn) logoutBtn.classList.remove('hidden');
            
            const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🔔 BATI AJUDE!' : '🔔 BATI BINGO!';
            if (shoutBingoBtn) shoutBingoBtn.innerHTML = currentTitle;
            showAttendeeAlert("Cadastro realizado com sucesso!");
        } else {
            showAttendeeAlert("Preencha todos os campos e aceite os termos.");
        }
    });

    function isValidCPF(cpf: string) {
        cpf = cpf.replace(/\D/g, '');
        if (cpf.length !== 11) return false;
        if (/^(\d)\1+$/.test(cpf)) return false;
        let sum = 0;
        let remainder;
        for (let i = 1; i <= 9; i++) sum = sum + parseInt(cpf.substring(i - 1, i)) * (11 - i);
        remainder = (sum * 10) % 11;
        if ((remainder === 10) || (remainder === 11)) remainder = 0;
        if (remainder !== parseInt(cpf.substring(9, 10))) return false;
        sum = 0;
        for (let i = 1; i <= 10; i++) sum = sum + parseInt(cpf.substring(i - 1, i)) * (12 - i);
        remainder = (sum * 10) % 11;
        if ((remainder === 10) || (remainder === 11)) remainder = 0;
        if (remainder !== parseInt(cpf.substring(10, 11))) return false;
        return true;
    }

    const checkFormValidity = () => {
        if (isValidCPF(cpfInput.value) && lgpdCheckbox.checked && nameInput.value.trim().length > 0) {
            authProvidersSection?.classList.remove('opacity-50', 'pointer-events-none');
        } else {
            authProvidersSection?.classList.add('opacity-50', 'pointer-events-none');
        }
    };
    
    nameInput?.addEventListener('input', checkFormValidity);

    cpfInput?.addEventListener('input', () => {
        let val = cpfInput.value.replace(/\D/g, '');
        if (val.length > 11) val = val.slice(0, 11);
        if (val.length > 9) val = val.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
        else if (val.length > 6) val = val.replace(/(\d{3})(\d{3})(\d{1,3})/, "$1.$2.$3");
        else if (val.length > 3) val = val.replace(/(\d{3})(\d{1,3})/, "$1.$2");
        cpfInput.value = val;
        
        checkFormValidity();
    });

    lgpdCheckbox?.addEventListener('change', checkFormValidity);

    const sendBingoClaim = async () => {
        if (!attendeeUserData) return;
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const targetEventId = urlParams.get('event');
            if (!targetEventId) {
                showAttendeeAlert("ID do evento não encontrado.");
                return;
            }
            const activeGame = (window as any).currentActiveGame || 'default';
            const claimsRef = collection(db, `events/${targetEventId}/games/${activeGame}/bingoClaims`);
            
            shoutBingoBtn.innerHTML = "⏳ ENVIANDO...";
            shoutBingoBtn.disabled = true;

            const claimUuid = 'public-' + attendeeUserData.uid;
            await setDoc(doc(claimsRef, claimDocId(claimUuid)), {
                uuid: claimUuid,
                series: 0,
                name: attendeeUserData.displayName || 'Público',
                cpf: attendeeUserData.cpf || cpfInput?.value || '',
                timestamp: Date.now()
            });

            shoutBingoBtn.innerHTML = "✅ ENVIADO!";
            shoutBingoBtn.classList.remove('from-red-600', 'to-rose-600');
            shoutBingoBtn.classList.add('from-emerald-600', 'to-green-600');
            showAttendeeAlert("BINGO enviado para a banca! Aguarde conferência oficial.");

            setTimeout(() => {
                const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🔔 BATI AJUDE!' : '🔔 BATI BINGO!';
                shoutBingoBtn.innerHTML = currentTitle;
                shoutBingoBtn.classList.add('from-red-600', 'to-rose-600');
                shoutBingoBtn.classList.remove('from-emerald-600', 'to-green-600');
                shoutBingoBtn.disabled = false;
            }, 10000);

        } catch (e: any) {
            console.error(e);
            const errMsg = e.message || "Tente novamente.";
            showAttendeeAlert("Erro ao enviar BINGO: " + errMsg);
            const currentTitle = (window as any).currentBingoTitle === 'AJUDE' ? '🚨 AJUDE!' : '🚨 BINGO!';
            shoutBingoBtn.innerHTML = currentTitle;
            shoutBingoBtn.disabled = false;
        }
    };
}

function startAttendee() {
    initializeAttendeeApp();
    initAttendeeModals();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startAttendee);
} else {
    startAttendee();
}
