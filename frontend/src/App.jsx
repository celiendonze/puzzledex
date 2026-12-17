import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { TimerProvider, useTimer } from './context/TimerContext';
import Header from './components/Header';
import PwaInstallPrompt from './components/PwaInstallPrompt';
import CatalogPage from './pages/CatalogPage';
import PuzzleDetailPage from './pages/PuzzleDetailPage';
import StatsPage from './pages/StatsPage';
import BackupPage from './pages/BackupPage';
import PuzzleModal from './components/PuzzleModal';
import { getPuzzles, getPuzzle, createPuzzle, updatePuzzle, uploadImage, getBrands } from './api';

function parseLocation(pathname) {
  if (pathname === '/stats') return { view: 'stats', puzzleId: null };
  if (pathname === '/backup') return { view: 'backup', puzzleId: null };
  const puzzleMatch = pathname.match(/^\/puzzle\/([^/]+)$/);
  if (puzzleMatch) return { view: 'detail', puzzleId: decodeURIComponent(puzzleMatch[1]) };
  return { view: 'catalog', puzzleId: null };
}

function getPathForView(view, puzzleId = null) {
  if (view === 'detail' && puzzleId) return `/puzzle/${encodeURIComponent(puzzleId)}`;
  if (view === 'stats') return '/stats';
  if (view === 'backup') return '/backup';
  return '/';
}

function AppContent() {
  const initialRoute = parseLocation(window.location.pathname);
  const [currentView, setCurrentView] = useState(initialRoute.view); // 'catalog' | 'detail' | 'stats' | 'backup'
  const [puzzles, setPuzzles] = useState([]);
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(true);

  // Vue détail d'un puzzle
  const [selectedPuzzleId, setSelectedPuzzleId] = useState(initialRoute.puzzleId);
  const [selectedPuzzleDetail, setSelectedPuzzleDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const detailRequestIdRef = useRef(0);
  const currentViewRef = useRef(initialRoute.view);

  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  // Modale d'ajout / édition de puzzle
  const [modalOpen, setModalOpen] = useState(false);
  const [puzzleToEdit, setPuzzleToEdit] = useState(null);

  const {
    startPuzzleTimer,
    syncTimersFromPuzzles,
    syncTimerFromPuzzleDetail,
    clearPuzzleTimer,
  } = useTimer();

  // Chargement des puzzles (avec synchronisation des chronomètres depuis la DB)
  const fetchPuzzles = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const data = await getPuzzles();
      setPuzzles(data);
      syncTimersFromPuzzles(data);
      const b = await getBrands();
      setBrands(b);
    } catch (err) {
      console.error("Erreur lors du chargement des puzzles :", err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [syncTimersFromPuzzles]);

  useEffect(() => {
    fetchPuzzles();
  }, [fetchPuzzles]);

  // Chargement du détail lorsqu'un puzzle est sélectionné (protégé contre les conditions de course)
  const fetchPuzzleDetail = useCallback(async (id, { silent = false } = {}) => {
    if (!id) return;
    const reqId = ++detailRequestIdRef.current;
    try {
      if (!silent) setLoadingDetail(true);
      const detail = await getPuzzle(id);
      if (reqId === detailRequestIdRef.current) {
        setSelectedPuzzleDetail(detail);
        syncTimerFromPuzzleDetail(detail);
      }
    } catch (err) {
      console.error("Erreur détail puzzle :", err);
    } finally {
      if (!silent && reqId === detailRequestIdRef.current) {
        setLoadingDetail(false);
      }
    }
  }, [syncTimerFromPuzzleDetail]);

  // Resynchroniser les chronomètres multi-appareils au retour sur l'onglet ou la fenêtre
  useEffect(() => {
    const syncOnResume = () => {
      if (document.visibilityState === 'visible') {
        fetchPuzzles({ silent: true });
        if (selectedPuzzleId) {
          fetchPuzzleDetail(selectedPuzzleId, { silent: true });
        }
      }
    };
    document.addEventListener('visibilitychange', syncOnResume);
    window.addEventListener('focus', syncOnResume);
    return () => {
      document.removeEventListener('visibilitychange', syncOnResume);
      window.removeEventListener('focus', syncOnResume);
    };
  }, [fetchPuzzles, fetchPuzzleDetail, selectedPuzzleId]);

  // Initialisation de l'historique navigateur pour que le bouton Retour mobile (PWA) revienne à l'accueil
  useEffect(() => {
    const initial = parseLocation(window.location.pathname);
    if (initial.view === 'catalog') {
      window.history.replaceState({ view: 'catalog', puzzleId: null, isRoot: true }, '', '/');
    } else {
      window.history.replaceState({ view: 'catalog', puzzleId: null, isRoot: true }, '', '/');
      window.history.pushState(
        { view: initial.view, puzzleId: initial.puzzleId, isRoot: false },
        '',
        getPathForView(initial.view, initial.puzzleId)
      );
      if (initial.view === 'detail' && initial.puzzleId) {
        fetchPuzzleDetail(initial.puzzleId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Écoute du bouton Retour / Suivant du navigateur et de la PWA mobile
  useEffect(() => {
    const handlePopState = (event) => {
      setModalOpen(false);
      const target =
        event.state && event.state.view
          ? { view: event.state.view, puzzleId: event.state.puzzleId || null }
          : parseLocation(window.location.pathname);

      if (target.view === 'detail' && target.puzzleId) {
        setSelectedPuzzleId(target.puzzleId);
        fetchPuzzleDetail(target.puzzleId);
        setCurrentView('detail');
      } else {
        const wasNonCatalog = currentViewRef.current !== 'catalog';
        setCurrentView(target.view);
        setSelectedPuzzleId(null);
        if (target.view === 'catalog' && wasNonCatalog) {
          fetchPuzzles({ silent: true });
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [fetchPuzzles, fetchPuzzleDetail]);

  // Navigation centralisée avec synchronisation de l'historique (Retour -> toujours vers l'accueil)
  const navigateTo = useCallback((view, puzzleId = null, { refreshPuzzles = false, clearDeleted = false } = {}) => {
    if (view === 'catalog') {
      currentViewRef.current = 'catalog';
      setCurrentView('catalog');
      setSelectedPuzzleId(null);
      if (clearDeleted) setSelectedPuzzleDetail(null);
      if (refreshPuzzles) fetchPuzzles({ silent: true });

      if (window.history.state && !window.history.state.isRoot) {
        if (clearDeleted) {
          window.history.replaceState({ view: 'catalog', puzzleId: null, isRoot: false }, '', '/');
        }
        window.history.back();
      } else {
        window.history.replaceState({ view: 'catalog', puzzleId: null, isRoot: true }, '', '/');
      }
      return;
    }

    const path = getPathForView(view, puzzleId);
    const nextState = { view, puzzleId, isRoot: false };
    if (window.history.state && !window.history.state.isRoot) {
      window.history.replaceState(nextState, '', path);
    } else {
      window.history.pushState(nextState, '', path);
    }

    currentViewRef.current = view;
    if (view === 'detail' && puzzleId) {
      setSelectedPuzzleId(puzzleId);
      fetchPuzzleDetail(puzzleId);
      setCurrentView('detail');
    } else {
      setCurrentView(view);
      setSelectedPuzzleId(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [fetchPuzzles, fetchPuzzleDetail]);

  const handleSelectPuzzle = (id) => {
    navigateTo('detail', id);
  };

  // Action rapide depuis la carte : démarrer / reprendre le timer (en DB) et aller sur la fiche
  const handleQuickTimer = async (puzzle) => {
    if (puzzle.active_assembly_id) {
      try {
        await startPuzzleTimer(puzzle.id, puzzle.active_assembly_id);
      } catch (err) {
        console.error("Erreur démarrage chrono :", err);
      }
    }
    handleSelectPuzzle(puzzle.id);
  };

  // Enregistrement puzzle (création ou mise à jour + photo initiale avant rafraîchissement)
  const handleSavePuzzle = async (payload, idToUpdate = null, initialImageFile = null) => {
    let result;
    if (idToUpdate) {
      result = await updatePuzzle(idToUpdate, payload);
      if (selectedPuzzleId === idToUpdate) {
        await fetchPuzzleDetail(idToUpdate);
      }
    } else {
      result = await createPuzzle(payload);
      if (initialImageFile && result && result.id) {
        await uploadImage(result.id, initialImageFile, true);
      }
    }
    await fetchPuzzles({ silent: true });
    return result;
  };

  return (
    <div className="min-h-screen bg-atelier-bg text-atelier-text flex flex-col font-sans transition-colors duration-200">
      
      {/* Bannière d'installation PWA mobile */}
      <PwaInstallPrompt />

      {/* Barre supérieure */}
      <Header
        currentView={currentView}
        setCurrentView={(view) => {
          navigateTo(view, null, { refreshPuzzles: view === 'catalog' && currentView !== 'catalog' });
        }}
        onOpenCreateModal={() => {
          setPuzzleToEdit(null);
          setModalOpen(true);
        }}
        onSelectPuzzle={handleSelectPuzzle}
      />

      {/* Contenu principal */}
      <main className="flex-grow max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {currentView === 'catalog' && (
          <CatalogPage
            puzzles={puzzles}
            loading={loading}
            onSelectPuzzle={handleSelectPuzzle}
            onQuickTimer={handleQuickTimer}
            onOpenCreateModal={() => {
              setPuzzleToEdit(null);
              setModalOpen(true);
            }}
            availableBrands={brands}
          />
        )}

        {currentView === 'detail' && (
          loadingDetail ? (
            <div className="py-20 text-center text-atelier-muted">
              Chargement de la fiche puzzle...
            </div>
          ) : selectedPuzzleDetail ? (
            <PuzzleDetailPage
              puzzle={selectedPuzzleDetail}
              onBack={() => {
                navigateTo('catalog', null, { refreshPuzzles: true });
              }}
              onRefresh={() => {
                fetchPuzzleDetail(selectedPuzzleId, { silent: true });
                fetchPuzzles({ silent: true });
              }}
              onEditPuzzle={(p) => {
                setPuzzleToEdit(p);
                setModalOpen(true);
              }}
              onPuzzleDeleted={(deletedId) => {
                if (deletedId) clearPuzzleTimer(deletedId);
                navigateTo('catalog', null, { refreshPuzzles: true, clearDeleted: true });
              }}
            />
          ) : (
            <div className="py-20 text-center text-atelier-muted">
              Puzzle non trouvé.
            </div>
          )
        )}

        {currentView === 'stats' && (
          <StatsPage />
        )}

        {currentView === 'backup' && (
          <BackupPage
            onDataRestored={() => {
              fetchPuzzles();
            }}
          />
        )}
      </main>

      {/* Pied de page simple et discret */}
      <footer className="border-t border-atelier-border/60 py-6 text-center text-xs text-atelier-muted bg-atelier-surface/40">
        <p className="font-serif">
          🧩 PuzzleDex • Carnet & Chronomètre de Puzzles en réseau local
        </p>
      </footer>

      {/* Modale Création / Modification Puzzle */}
      <PuzzleModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        puzzleToEdit={puzzleToEdit}
        availableBrands={brands}
        onSave={handleSavePuzzle}
      />

    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <TimerProvider>
        <AppContent />
      </TimerProvider>
    </ThemeProvider>
  );
}
