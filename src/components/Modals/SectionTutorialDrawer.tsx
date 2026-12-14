import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Lightbulb,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../../types/market';
import { SECTION_TUTORIALS, type SectionTutorial } from '../../data/sectionTutorials';
import { getVisibleWorkspaces } from '../../utils/workspaceNavigation';

const STORAGE_KEY = 'indus_tutorial_progress_v1';

type ProgressMap = Record<string, string[]>;

function loadProgress(): ProgressMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ProgressMap) : {};
  } catch {
    return {};
  }
}

function saveProgress(next: ProgressMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // non-fatal if storage is restricted
  }
}

interface SectionTutorialDrawerProps {
  open: boolean;
  activeSection: NavSectionId;
  initialSection?: NavSectionId | null;
  isOwner: boolean;
  onClose: () => void;
  onNavigateSection: (section: NavSectionId) => void;
  onOpenCopilotWithPrompt?: (prompt: string) => void;
}

export const SectionTutorialDrawer: React.FC<SectionTutorialDrawerProps> = ({
  open,
  activeSection,
  initialSection = null,
  isOwner,
  onClose,
  onNavigateSection,
  onOpenCopilotWithPrompt,
}) => {
  const [viewMode, setViewMode] = useState<'WALKTHROUGH' | 'INDEX'>('WALKTHROUGH');
  const [selectedSection, setSelectedSection] = useState<NavSectionId>(activeSection);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [indexQuery, setIndexQuery] = useState('');
  const [progress, setProgress] = useState<ProgressMap>(() => loadProgress());

  // Sync to activeSection whenever activeSection changes or drawer opens with explicit target
  useEffect(() => {
    if (!open) return;
    if (initialSection) {
      setSelectedSection(initialSection);
      setViewMode('WALKTHROUGH');
      setActiveStepIdx(0);
    } else {
      setSelectedSection(activeSection);
      setActiveStepIdx(0);
    }
  }, [open, initialSection, activeSection]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const visibleWorkspaces = useMemo(() => getVisibleWorkspaces(isOwner, 'ALL'), [isOwner]);

  const tutorial: SectionTutorial =
    SECTION_TUTORIALS[selectedSection] ?? SECTION_TUTORIALS[activeSection] ?? SECTION_TUTORIALS.briefing;

  const completedIds = progress[tutorial.id] ?? [];
  const completedCount = tutorial.steps.filter((s) => completedIds.includes(s.id)).length;
  const totalSteps = tutorial.steps.length;
  const clampedStepIdx = Math.min(activeStepIdx, Math.max(0, totalSteps - 1));
  const currentStep = tutorial.steps[clampedStepIdx];
  const isCurrentStepDone = currentStep ? completedIds.includes(currentStep.id) : false;

  const overallStats = useMemo(() => {
    let totalAllSteps = 0;
    let totalDoneSteps = 0;
    let completedSections = 0;
    let totalSections = 0;
    for (const ws of visibleWorkspaces) {
      for (const tab of ws.subTabs) {
        const tut = SECTION_TUTORIALS[tab.id];
        if (!tut) continue;
        totalSections += 1;
        totalAllSteps += tut.steps.length;
        const done = (progress[tut.id] ?? []).filter((id) =>
          tut.steps.some((st) => st.id === id)
        ).length;
        totalDoneSteps += done;
        if (done === tut.steps.length && tut.steps.length > 0) {
          completedSections += 1;
        }
      }
    }
    return { totalAllSteps, totalDoneSteps, completedSections, totalSections };
  }, [visibleWorkspaces, progress]);

  const filteredWorkspaces = useMemo(() => {
    const q = indexQuery.trim().toLowerCase();
    if (!q) return visibleWorkspaces;
    return visibleWorkspaces
      .map((ws) => ({
        ...ws,
        subTabs: ws.subTabs.filter((tab) => {
          const tut = SECTION_TUTORIALS[tab.id];
          if (!tut) return false;
          return (
            tut.title.toLowerCase().includes(q) ||
            tut.tagline.toLowerCase().includes(q) ||
            tut.workspaceLabel.toLowerCase().includes(q) ||
            tut.keyMetrics.some((m) => m.term.toLowerCase().includes(q))
          );
        }),
      }))
      .filter((ws) => ws.subTabs.length > 0);
  }, [visibleWorkspaces, indexQuery]);

  if (!open) return null;

  const toggleStepDone = (sectionId: NavSectionId, stepId: string, forceDone?: boolean) => {
    setProgress((prev) => {
      const existing = new Set(prev[sectionId] ?? []);
      const shouldAdd = forceDone !== undefined ? forceDone : !existing.has(stepId);
      if (shouldAdd) existing.add(stepId);
      else existing.delete(stepId);
      const next: ProgressMap = { ...prev, [sectionId]: Array.from(existing) };
      saveProgress(next);
      return next;
    });
  };

  const handleCompleteAndNext = () => {
    if (currentStep) {
      toggleStepDone(tutorial.id, currentStep.id, true);
    }
    if (clampedStepIdx < totalSteps - 1) {
      setActiveStepIdx(clampedStepIdx + 1);
    }
  };

  const handleResetSection = () => {
    setProgress((prev) => {
      const next = { ...prev };
      delete next[tutorial.id];
      saveProgress(next);
      return next;
    });
    setActiveStepIdx(0);
  };

  const handleSelectTutorial = (id: NavSectionId, navigateAlso = false) => {
    setSelectedSection(id);
    setActiveStepIdx(0);
    setViewMode('WALKTHROUGH');
    if (navigateAlso) {
      onNavigateSection(id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end pointer-events-none"
      role="dialog"
      aria-modal="false"
      aria-label="Indus Equity Desk Section Tutorial"
      data-testid="section-tutorial-drawer"
    >
      <div className="pointer-events-auto w-full sm:w-[460px] max-w-full h-full bg-nv-chrome border-l border-nv-border shadow-2xl flex flex-col">
        {/* Top Drawer Header */}
        <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between gap-2 shrink-0 bg-nv-surface">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-md bg-nv-info/15 border border-nv-info/30 text-nv-info flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-nv-ink truncate">
                Desk Academy &amp; Section Guide
              </div>
              <div className="text-[11px] text-nv-ink-muted truncate">
                {overallStats.completedSections}/{overallStats.totalSections} sections mastered ·{' '}
                {overallStats.totalDoneSteps}/{overallStats.totalAllSteps} steps
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onNavigateSection('tutorials');
                onClose();
              }}
              data-testid="tutorial-watch-video-btn"
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-400 transition-colors cursor-pointer inline-flex items-center gap-1"
            >
              Video Academy
              <ArrowRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'WALKTHROUGH' ? 'INDEX' : 'WALKTHROUGH'))}
              data-testid="tutorial-toggle-index-btn"
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer"
            >
              {viewMode === 'WALKTHROUGH' ? `All Sections (${overallStats.totalSections})` : 'Back to Guide'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tutorial drawer"
              data-testid="tutorial-close-btn"
              className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {viewMode === 'INDEX' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={indexQuery}
                onChange={(e) => setIndexQuery(e.target.value)}
                placeholder="Search sections, metrics (VGM, RRG, PCR, Piotroski)..."
                data-testid="tutorial-index-search"
                className="w-full h-9 pl-8 pr-3 rounded-md bg-nv-surface border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
              />
            </div>

            <div className="space-y-4">
              {filteredWorkspaces.map((ws) => (
                <div key={ws.id} className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-1">
                    {ws.label}
                  </div>
                  <div className="space-y-1.5">
                    {ws.subTabs.map((tab) => {
                      const tut = SECTION_TUTORIALS[tab.id];
                      if (!tut) return null;
                      const done = (progress[tut.id] ?? []).filter((id) =>
                        tut.steps.some((st) => st.id === id)
                      ).length;
                      const isAllDone = done === tut.steps.length && tut.steps.length > 0;
                      const isLive = activeSection === tut.id;

                      return (
                        <div
                          key={tut.id}
                          className={`p-2.5 rounded-lg border transition-colors ${
                            isLive
                              ? 'bg-nv-accent/10 border-nv-accent/40'
                              : 'bg-nv-surface border-nv-border hover:border-nv-border-strong'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleSelectTutorial(tut.id, true)}
                              data-testid={`tutorial-index-item-${tut.id}`}
                              className="flex-1 text-left min-w-0 cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-semibold text-nv-ink">
                                  {tut.title}
                                </span>
                                {isLive && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-nv-accent/20 text-nv-accent">
                                    Active
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-nv-ink-muted mt-0.5 line-clamp-2">
                                {tut.tagline}
                              </p>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSelectTutorial(tut.id, false)}
                              className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-mono font-semibold cursor-pointer ${
                                isAllDone
                                  ? 'bg-nv-positive/15 text-nv-positive'
                                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border border-nv-border'
                              }`}
                              title="Read guide without navigating away"
                            >
                              {isAllDone && <CheckCircle2 className="w-3 h-3" />}
                              <span>
                                {done}/{tut.steps.length}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Section Title & Sync Bar */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-info">
                    {tutorial.workspaceLabel}
                  </div>
                  <h2 className="text-sm font-bold text-nv-ink mt-0.5">{tutorial.title}</h2>
                  <p className="text-[11.5px] text-nv-ink-muted mt-0.5 leading-snug">
                    {tutorial.tagline}
                  </p>
                </div>
                {selectedSection !== activeSection && (
                  <button
                    type="button"
                    onClick={() => onNavigateSection(tutorial.id)}
                    data-testid="tutorial-goto-section-btn"
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-nv-accent text-white hover:opacity-90 cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>

              <p className="text-xs text-nv-ink-2 leading-relaxed">{tutorial.summary}</p>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {tutorial.bestFor.map((persona) => (
                  <span
                    key={persona}
                    className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10.5px] font-medium text-nv-ink-muted"
                  >
                    {persona}
                  </span>
                ))}
              </div>

              <div className="bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-[11px] text-nv-ink-muted leading-snug">
                <strong className="text-nv-info">Best Regime:</strong> {tutorial.bestRegimeHint}
              </div>
            </div>

            {/* Interactive Stepper */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-nv-ink">
                  Step-by-Step Walkthrough ({completedCount}/{totalSteps})
                </div>
                {completedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetSection}
                    className="inline-flex items-center gap-1 text-[11px] text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {/* Progress Bar */}
              <div className="w-full h-1.5 rounded-full bg-nv-canvas overflow-hidden">
                <div
                  className="h-full bg-nv-positive transition-all duration-200"
                  style={{ width: `${totalSteps > 0 ? (completedCount / totalSteps) * 100 : 0}%` }}
                />
              </div>

              {/* Step Pills */}
              <div className="flex items-center gap-1.5">
                {tutorial.steps.map((st, idx) => {
                  const done = completedIds.includes(st.id);
                  const active = idx === clampedStepIdx;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setActiveStepIdx(idx)}
                      data-testid={`tutorial-step-pill-${idx + 1}`}
                      className={`flex-1 h-7 rounded text-[11px] font-mono font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
                        active
                          ? 'bg-nv-accent/15 border-nv-accent text-nv-accent'
                          : done
                            ? 'bg-nv-positive/12 border-nv-positive/35 text-nv-positive'
                            : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {done ? <Check className="w-3 h-3" /> : <span>{idx + 1}</span>}
                    </button>
                  );
                })}
              </div>

              {/* Active Step Card */}
              {currentStep && (
                <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-mono uppercase tracking-wider text-nv-accent">
                      Step {clampedStepIdx + 1} of {totalSteps} · {currentStep.targetArea}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleStepDone(tutorial.id, currentStep.id)}
                      data-testid="tutorial-mark-step-btn"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                        isCurrentStepDone
                          ? 'bg-nv-positive/15 text-nv-positive'
                          : 'bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{isCurrentStepDone ? 'Completed' : 'Mark Done'}</span>
                    </button>
                  </div>
                  <div className="text-xs font-bold text-nv-ink">{currentStep.title}</div>
                  <p className="text-xs text-nv-ink-2 leading-relaxed">{currentStep.instruction}</p>

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      disabled={clampedStepIdx === 0}
                      onClick={() => setActiveStepIdx((i) => Math.max(0, i - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-nv-surface border border-nv-border text-nv-ink-2 hover:text-nv-ink disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCompleteAndNext}
                      data-testid="tutorial-next-step-btn"
                      className="inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-semibold bg-nv-primary text-nv-on-primary hover:opacity-90 cursor-pointer"
                    >
                      <span>
                        {clampedStepIdx < totalSteps - 1 ? 'Done & Next' : 'Finish Section'}
                      </span>
                      {clampedStepIdx < totalSteps - 1 ? (
                        <ChevronRight className="w-3.5 h-3.5" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Key Metrics Decoded */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-ink">
                <Compass className="w-3.5 h-3.5 text-nv-info" />
                <span>Key Metrics &amp; Signals Decoded</span>
              </div>
              <div className="space-y-2">
                {tutorial.keyMetrics.map((m) => (
                  <div
                    key={m.term}
                    className="bg-nv-canvas border border-nv-border rounded-md px-2.5 py-2"
                  >
                    <div className="text-[11.5px] font-semibold text-nv-ink">{m.term}</div>
                    <div className="text-[11px] text-nv-ink-muted mt-0.5 leading-snug">
                      {m.meaning}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Pro Tips & Mistakes */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-positive mb-1.5">
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>Desk Pro Tips</span>
                </div>
                <ul className="space-y-1.5 text-[11.5px] text-nv-ink-2">
                  {tutorial.proTips.map((tip, i) => (
                    <li key={i} className="flex items-start gap-1.5 leading-snug">
                      <span className="text-nv-positive font-bold">•</span>
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-nv-border pt-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-warn mb-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Common Mistakes to Avoid</span>
                </div>
                <ul className="space-y-1.5 text-[11.5px] text-nv-ink-2">
                  {tutorial.commonMistakes.map((err, i) => (
                    <li key={i} className="flex items-start gap-1.5 leading-snug">
                      <span className="text-nv-warn font-bold">•</span>
                      <span>{err}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Drawer Footer */}
        <div className="px-4 py-2.5 border-t border-nv-border bg-nv-surface flex items-center justify-between gap-2 shrink-0">
          {selectedSection !== activeSection ? (
            <button
              type="button"
              onClick={() => handleSelectTutorial(activeSection, false)}
              className="text-[11px] font-medium text-nv-info hover:underline cursor-pointer"
            >
              Sync to active section
            </button>
          ) : (
            <span className="text-[11px] text-nv-ink-subtle">
              Shortcut: <kbd className="px-1 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10px]">Shift+?</kbd>
            </span>
          )}

          {onOpenCopilotWithPrompt && (
            <button
              type="button"
              onClick={() => onOpenCopilotWithPrompt(tutorial.copilotPrompt)}
              data-testid="tutorial-ask-copilot-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11.5px] font-semibold bg-nv-accent/15 hover:bg-nv-accent/25 text-nv-accent border border-nv-accent/35 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask Copilot About This Section</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
