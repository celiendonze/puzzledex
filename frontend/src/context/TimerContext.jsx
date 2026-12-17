import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import {
  startAssemblyTimer,
  pauseAssemblyTimer,
  resetAssemblyTimer,
  finishAssemblyTimer,
} from '../api';

const TimerContext = createContext();

export function TimerProvider({ children }) {
  // État synchronisé avec la base de données par puzzleId :
  // { [puzzleId]: { assemblyId, baseUnsavedSeconds, syncedAt, isRunning } }
  const [timers, setTimers] = useState({});
  const [wakeLockEnabled, setWakeLockEnabled] = useState(true);
  const [tick, setTick] = useState(0);
  const wakeLockRef = useRef(null);

  // Vérifier si au moins un puzzle a son chronomètre actif
  const hasRunningTimer = Object.values(timers).some(t => t.isRunning);

  // Horloge de rafraîchissement (chaque demi-seconde quand au moins un chrono tourne)
  useEffect(() => {
    if (!hasRunningTimer) return;
    const interval = setInterval(() => {
      setTick(t => t + 1);
    }, 500);
    return () => clearInterval(interval);
  }, [hasRunningTimer]);

  // Gestion du WakeLock (écran toujours allumé sur mobile/tablette)
  useEffect(() => {
    async function requestWakeLock() {
      if ('wakeLock' in navigator && hasRunningTimer && wakeLockEnabled) {
        try {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        } catch (_) {}
      }
    }

    if (hasRunningTimer && wakeLockEnabled) {
      requestWakeLock();
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && hasRunningTimer && wakeLockEnabled) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [hasRunningTimer, wakeLockEnabled]);

  // Synchroniser les chronomètres depuis la liste des puzzles renvoyée par l'API
  const syncTimersFromPuzzles = useCallback((puzzlesList) => {
    if (!Array.isArray(puzzlesList)) return;
    const now = Date.now();
    const next = {};
    for (const p of puzzlesList) {
      if (p.active_assembly_id) {
        next[p.id] = {
          assemblyId: p.active_assembly_id,
          baseUnsavedSeconds: p.active_timer_live_unsaved_seconds || 0,
          syncedAt: now,
          isRunning: Boolean(p.active_timer_is_running),
        };
      }
    }
    setTimers(next);
  }, []);

  // Synchroniser le chronomètre d'un puzzle précis depuis son détail ou un retour d'endpoint timer
  const syncTimerFromAssembly = useCallback((puzzleId, assembly) => {
    const now = Date.now();
    setTimers(prev => {
      const copy = { ...prev };
      if (!assembly || assembly.status !== 'in_progress') {
        delete copy[puzzleId];
        return copy;
      }
      copy[puzzleId] = {
        assemblyId: assembly.id,
        baseUnsavedSeconds: assembly.timer_live_unsaved_seconds || 0,
        syncedAt: now,
        isRunning: Boolean(assembly.timer_is_running),
      };
      return copy;
    });
  }, []);

  const syncTimerFromPuzzleDetail = useCallback((puzzleDetail) => {
    if (!puzzleDetail) return;
    const active = (puzzleDetail.assemblies || []).find(a => a.status === 'in_progress') || null;
    syncTimerFromAssembly(puzzleDetail.id, active);
  }, [syncTimerFromAssembly]);

  const clearPuzzleTimer = useCallback((puzzleId) => {
    setTimers(prev => {
      if (!(puzzleId in prev)) return prev;
      const copy = { ...prev };
      delete copy[puzzleId];
      return copy;
    });
  }, []);

  // Récupérer le temps courant pour un puzzle (savedSeconds = sessions déjà enregistrées en DB)
  const getPuzzleTimer = (puzzleId, savedSeconds = 0) => {
    const pTimer = timers[puzzleId];
    if (!pTimer) {
      return {
        seconds: savedSeconds,
        unsavedSeconds: 0,
        isRunning: false,
        hasTimerInMemory: false,
      };
    }

    let unsaved = pTimer.baseUnsavedSeconds || 0;
    if (pTimer.isRunning && pTimer.syncedAt) {
      const delta = Math.max(0, Math.floor((Date.now() - pTimer.syncedAt) / 1000));
      unsaved += delta;
    }

    return {
      seconds: savedSeconds + unsaved,
      unsavedSeconds: unsaved,
      isRunning: Boolean(pTimer.isRunning),
      hasTimerInMemory: true,
    };
  };

  // Démarrer ou reprendre le chronomètre (persisté en DB)
  const startPuzzleTimer = async (puzzleId, assemblyId) => {
    if (!assemblyId) return null;
    const existing = timers[puzzleId];
    if (existing && existing.assemblyId === assemblyId && existing.isRunning) {
      return null;
    }

    const updated = await startAssemblyTimer(assemblyId);
    syncTimerFromAssembly(puzzleId, updated);
    return updated;
  };

  // Mettre en pause le chronomètre (cumule et sauvegarde le temps en DB)
  const pausePuzzleTimer = async (puzzleId, assemblyId) => {
    const targetAssemblyId = assemblyId || timers[puzzleId]?.assemblyId;
    if (!targetAssemblyId) return null;

    const updated = await pauseAssemblyTimer(targetAssemblyId);
    syncTimerFromAssembly(puzzleId, updated);
    return updated;
  };

  // Réinitialiser le temps chronométré non enregistré à zéro (persisté en DB)
  const resetPuzzleTimer = async (puzzleId, assemblyId) => {
    const targetAssemblyId = assemblyId || timers[puzzleId]?.assemblyId;
    if (!targetAssemblyId) return null;

    const updated = await resetAssemblyTimer(targetAssemblyId);
    syncTimerFromAssembly(puzzleId, updated);
    return updated;
  };

  // Terminer l'assemblage : enregistre le chrono en attente comme session et clôture la réalisation
  const finishPuzzleAssembly = async (puzzleId, assemblyId, notes = '') => {
    const updated = await finishAssemblyTimer(assemblyId, notes);
    clearPuzzleTimer(puzzleId);
    return updated;
  };

  return (
    <TimerContext.Provider
      value={{
        timers,
        tick,
        wakeLockEnabled,
        setWakeLockEnabled,
        syncTimersFromPuzzles,
        syncTimerFromPuzzleDetail,
        syncTimerFromAssembly,
        clearPuzzleTimer,
        getPuzzleTimer,
        startPuzzleTimer,
        pausePuzzleTimer,
        resetPuzzleTimer,
        finishPuzzleAssembly,
      }}
    >
      {children}
    </TimerContext.Provider>
  );
}

export function useTimer() {
  return useContext(TimerContext);
}

// Utilitaires de formatage
export function formatDigitalTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatFriendlyDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds || 0));
  if (sec === 0) return '0s';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;

  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
  if (m > 0) {
    return `${m}m ${String(s).padStart(2, '0')}s`;
  }
  return `${s}s`;
}
