import React, { useState } from 'react';
import { useTimer, formatDigitalTime } from '../context/TimerContext';
import { Play, Pause, RotateCcw, CheckCircle2 } from 'lucide-react';

export default function TimerWidget({ puzzle, activeAssembly, onFinishClick, onFinishAssemblyClick }) {
  const handleFinish = onFinishClick || onFinishAssemblyClick;
  const [busy, setBusy] = useState(false);
  const {
    getPuzzleTimer,
    startPuzzleTimer,
    pausePuzzleTimer,
    resetPuzzleTimer,
    wakeLockEnabled,
    setWakeLockEnabled,
  } = useTimer();

  // Temps total = sessions déjà enregistrées en DB + temps en cours/pause persisté en DB
  const savedSeconds = activeAssembly?.total_duration_seconds || 0;
  const timerInfo = getPuzzleTimer(puzzle.id, savedSeconds);
  const { seconds, unsavedSeconds, isRunning } = timerInfo;

  const handleStartOrPause = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (isRunning) {
        await pausePuzzleTimer(puzzle.id, activeAssembly.id);
      } else {
        await startPuzzleTimer(puzzle.id, activeAssembly.id);
      }
    } catch (err) {
      alert(err.message || 'Erreur lors de la synchronisation du chronomètre');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (busy || unsavedSeconds === 0) return;
    if (window.confirm("Voulez-vous remettre à zéro le temps en cours non enregistré de ce chronomètre ?")) {
      setBusy(true);
      try {
        await resetPuzzleTimer(puzzle.id, activeAssembly.id);
      } catch (err) {
        alert(err.message || 'Erreur lors de la réinitialisation du chronomètre');
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <div className="bg-atelier-subtle border-2 border-atelier-border rounded-2xl p-5 sm:p-7 text-center shadow-sm">
      
      {/* Badge de la réalisation en cours */}
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-atelier-amberLight text-atelier-amber border border-atelier-amber/40 mb-2 sm:mb-3 shadow-sm">
        <span>⚙️</span>
        <span>Réalisation #{activeAssembly.run_number} en cours</span>
      </div>

      {/* Grand affichage digital */}
      <div className="font-mono text-5xl sm:text-6xl font-bold tracking-wider text-atelier-text my-2 sm:my-4 select-none">
        {formatDigitalTime(seconds)}
      </div>

      {/* Boutons d'action alignés pour mobile & desktop */}
      <div className="mt-5 sm:mt-6 max-w-md mx-auto flex flex-col gap-3">
        
        {/* Ligne 1 : Démarrer / Pause */}
        <button
          onClick={handleStartOrPause}
          disabled={busy}
          className={`w-full flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-xl text-base font-bold shadow-sm transition-all transform active:scale-[0.98] disabled:opacity-60 cursor-pointer ${
            isRunning
              ? 'bg-amber-500 hover:bg-amber-600 text-stone-900'
              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
          }`}
        >
          {isRunning ? (
            <>
              <Pause className="w-5 h-5 fill-current" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-5 h-5 fill-current" />
              <span>{seconds > 0 ? 'Reprendre' : 'Démarrer'}</span>
            </>
          )}
        </button>

        {/* Ligne 2 : Réinitialiser et Terminer côte à côte */}
        <div className="grid grid-cols-2 gap-3 w-full">
          {/* Bouton Réinitialiser */}
          <button
            onClick={handleReset}
            disabled={busy || unsavedSeconds === 0}
            className="flex items-center justify-center gap-1.5 py-3 px-4 rounded-xl text-xs sm:text-sm font-semibold bg-atelier-surface border border-atelier-border text-atelier-muted hover:text-atelier-text hover:bg-atelier-border/40 transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            title="Remettre à zéro le temps en cours non encore enregistré"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Réinitialiser</span>
          </button>

          {/* Bouton Terminer */}
          <button
            onClick={handleFinish}
            disabled={busy}
            className="flex items-center justify-center gap-1.5 py-3 px-4 rounded-xl text-xs sm:text-sm font-bold bg-atelier-sauge hover:bg-emerald-700 text-white shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
            title="Valider la fin de l'assemblage et enregistrer le chrono actuel"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Terminer</span>
          </button>
        </div>

      </div>

      {/* Option Écran toujours allumé (WakeLock) */}
      <div className="mt-4 sm:mt-5 flex items-center justify-center gap-2 text-xs text-atelier-muted">
        <input
          type="checkbox"
          id="wake-lock-toggle"
          checked={wakeLockEnabled}
          onChange={e => setWakeLockEnabled(e.target.checked)}
          className="rounded border-atelier-border text-atelier-primary focus:ring-atelier-primary cursor-pointer w-4 h-4"
        />
        <label htmlFor="wake-lock-toggle" className="cursor-pointer select-none">
          Garder l'écran allumé pendant le chronométrage
        </label>
      </div>

    </div>
  );
}
