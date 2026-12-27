import React, { useMemo, useState } from 'react';
import { Award, ArrowRight, CheckCircle2, Circle, GraduationCap, Lock, Printer } from 'lucide-react';
import { ACADEMY_TRACKS, type AcademyTrack } from '../../data/academyCourses';
import type { NavSectionId } from '../../types/market';
import { useSubscription } from '../../hooks/useSubscription';
import { trackClientEvent } from '../../hooks/useClientTracker';

const STORAGE_KEY = 've_academy_progress_v1';

interface AcademyProgress {
  completedLessons: string[];
  passedQuizzes: string[];
}

function loadProgress(): AcademyProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { completedLessons: [], passedQuizzes: [] };
    const p = JSON.parse(raw) as Partial<AcademyProgress>;
    return {
      completedLessons: Array.isArray(p.completedLessons) ? p.completedLessons : [],
      passedQuizzes: Array.isArray(p.passedQuizzes) ? p.passedQuizzes : [],
    };
  } catch {
    return { completedLessons: [], passedQuizzes: [] };
  }
}

function saveProgress(next: AcademyProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

function printCertificate(track: AcademyTrack): void {
  const dateStr = new Date().toISOString().slice(0, 10);
  const html = `<!doctype html><html><head><title>VectorEdge Certificate</title>
  <style>body{font-family:Georgia,serif;background:#f8f3e7;display:flex;justify-content:center;padding:48px}
  .cert{background:#fff;border:6px double #1c1c1e;padding:56px 64px;max-width:760px;text-align:center}
  h1{font-size:34px;margin:10px 0;color:#1c1c1e}.accent{color:#f05c00;font-family:system-ui,sans-serif;font-weight:700;letter-spacing:2px;font-size:12px}
  .title{font-size:26px;font-weight:bold;margin:16px 0;color:#1c1c1e}.meta{font-family:system-ui,sans-serif;font-size:12px;color:#666;margin-top:32px}</style></head>
  <body><div class="cert"><div class="accent">VECTOREDGE ACADEMY · CERTIFICATE OF COMPLETION</div>
  <h1>${track.title}</h1><p style="color:#555">${track.subtitle}</p>
  <div class="title">Completed &amp; Quiz Passed</div>
  <div class="meta">Issued: ${dateStr} · Level: ${track.level} · Educational completion only — not SEBI certification.</div>
  </div><script>window.print()</script></body></html>`;
  const w = window.open('', '_blank', 'width=840,height=620');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export const AcademyTrackPanel: React.FC<{
  onJumpToSection?: (section: NavSectionId) => void;
}> = ({ onJumpToSection }) => {
  const { hasTier, openPricingModal } = useSubscription();
  const [progress, setProgress] = useState<AcademyProgress>(() => loadProgress());
  const [activeTrackId, setActiveTrackId] = useState<string>(ACADEMY_TRACKS[0].id);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [quizResult, setQuizResult] = useState<{ trackId: string; passed: boolean; score: number; total: number } | null>(null);

  const activeTrack = useMemo(
    () => ACADEMY_TRACKS.find((t) => t.id === activeTrackId) ?? ACADEMY_TRACKS[0],
    [activeTrackId]
  );
  const unlocked = hasTier(activeTrack.tier);

  const toggleLesson = (lessonId: string) => {
    setProgress((prev) => {
      const exists = prev.completedLessons.includes(lessonId);
      const next: AcademyProgress = {
        ...prev,
        completedLessons: exists
          ? prev.completedLessons.filter((id) => id !== lessonId)
          : [...prev.completedLessons, lessonId],
      };
      saveProgress(next);
      return next;
    });
  };

  const submitQuiz = (track: AcademyTrack) => {
    let score = 0;
    for (const q of track.quiz) {
      if (answers[q.id] === q.correctIndex) score += 1;
    }
    const passed = score === track.quiz.length;
    setQuizResult({ trackId: track.id, passed, score, total: track.quiz.length });
    if (passed && !progress.passedQuizzes.includes(track.id)) {
      const next: AcademyProgress = {
        ...progress,
        passedQuizzes: [...progress.passedQuizzes, track.id],
      };
      setProgress(next);
      saveProgress(next);
      trackClientEvent('ACADEMY_COMPLETE', 'tutorials', { trackId: track.id });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
      {/* Track Picker */}
      <div className="space-y-2">
        {ACADEMY_TRACKS.map((tr) => {
          const doneCount = tr.lessons.filter((l) => progress.completedLessons.includes(l.id)).length;
          const pct = Math.round((doneCount / tr.lessons.length) * 100);
          const quizPassed = progress.passedQuizzes.includes(tr.id);
          const isUnlocked = hasTier(tr.tier);
          return (
            <button
              key={tr.id}
              type="button"
              onClick={() => {
                setActiveTrackId(tr.id);
                setQuizResult(null);
              }}
              className={`w-full text-left rounded-xl border p-3 space-y-1.5 cursor-pointer transition-colors ${
                activeTrackId === tr.id
                  ? 'border-nv-accent bg-nv-surface ring-1 ring-nv-accent/30'
                  : 'border-nv-border bg-nv-surface hover:border-nv-accent/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                  {!isUnlocked && <Lock className="w-2.5 h-2.5" />}
                  {tr.tier === 'FREE' ? 'FREE' : tr.tier} · {tr.level}
                </span>
                {quizPassed && <Award className="w-4 h-4 text-emerald-500" />}
              </div>
              <div className="font-bold text-nv-ink text-[13px] leading-snug">{tr.title}</div>
              <div className="flex justify-between text-[10.5px] font-mono text-nv-ink-muted">
                <span>{doneCount}/{tr.lessons.length} lessons · {tr.estMinutes}m</span>
                <span>{pct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-nv-canvas overflow-hidden">
                <div className="h-full bg-nv-accent rounded-full" style={{ width: `${pct}%` }} />
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Track Detail */}
      <div className="lg:col-span-2 rounded-xl border border-nv-border bg-nv-surface p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-nv-border pb-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase text-nv-accent">
              <GraduationCap className="w-3.5 h-3.5" />
              {activeTrack.badge} · {activeTrack.estMinutes} mins
            </div>
            <h3 className="text-base font-bold text-nv-ink mt-0.5">{activeTrack.title}</h3>
            <p className="text-xs text-nv-ink-muted mt-0.5">{activeTrack.subtitle}</p>
          </div>
          {progress.passedQuizzes.includes(activeTrack.id) && (
            <button
              type="button"
              onClick={() => printCertificate(activeTrack)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer hover:opacity-90"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Certificate
            </button>
          )}
        </div>

        {!unlocked ? (
          <div className="py-10 text-center space-y-3">
            <Lock className="w-8 h-8 text-nv-accent mx-auto" />
            <div className="text-sm font-bold text-nv-ink">Requires {activeTrack.tier} Plan</div>
            <p className="text-xs text-nv-ink-muted max-w-md mx-auto">
              Upgrade to unlock this mastery track, quiz, certificate, and live strategy walkthroughs.
            </p>
            <button
              type="button"
              onClick={() => openPricingModal(activeTrack.tier)}
              className="h-9 px-5 rounded-lg bg-nv-accent text-white font-bold cursor-pointer hover:opacity-90"
            >
              View Plans &amp; Upgrade
            </button>
          </div>
        ) : (
          <>
            {/* Lessons */}
            <div className="space-y-2.5">
              {activeTrack.lessons.map((lesson, idx) => {
                const done = progress.completedLessons.includes(lesson.id);
                return (
                  <div key={lesson.id} className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleLesson(lesson.id)}
                        className="inline-flex items-center gap-2 font-bold text-nv-ink cursor-pointer text-left"
                      >
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-nv-ink-muted shrink-0" />
                        )}
                        <span>{idx + 1}. {lesson.title}</span>
                        <span className="text-[10.5px] font-mono text-nv-ink-muted font-normal">({lesson.durationMin}m)</span>
                      </button>
                      {onJumpToSection && (
                        <button
                          type="button"
                          onClick={() => onJumpToSection(lesson.targetSection)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-accent/15 text-nv-accent font-semibold cursor-pointer hover:bg-nv-accent/25"
                        >
                          {lesson.actionLabel}
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <p className="text-[11.5px] text-nv-ink-2 pl-6">{lesson.summary}</p>
                    <ul className="list-disc pl-10 space-y-0.5 text-[11px] text-nv-ink-muted">
                      {lesson.keyTakeaways.map((t) => <li key={t}>{t}</li>)}
                    </ul>
                  </div>
                );
              })}
            </div>

            {/* Track Quiz */}
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-3.5 space-y-3">
              <div className="font-bold text-nv-ink">Quick Mastery Check ({activeTrack.quiz.length} questions)</div>
              {activeTrack.quiz.map((q, qi) => (
                <div key={q.id} className="space-y-1.5">
                  <div className="font-semibold text-nv-ink">{qi + 1}. {q.prompt}</div>
                  <div className="space-y-1 pl-2">
                    {q.options.map((opt, oi) => (
                      <label key={opt} className="flex items-center gap-2 cursor-pointer text-[11.5px] text-nv-ink-2">
                        <input
                          type="radio"
                          name={q.id}
                          checked={answers[q.id] === oi}
                          onChange={() => setAnswers({ ...answers, [q.id]: oi })}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                  {quizResult?.trackId === activeTrack.id && (
                    <div className={`text-[11px] pl-2 ${answers[q.id] === q.correctIndex ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                      {q.explanation}
                    </div>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => submitQuiz(activeTrack)}
                  className="h-8 px-4 rounded bg-nv-primary text-nv-on-primary font-bold cursor-pointer"
                >
                  Submit Quiz
                </button>
                {quizResult?.trackId === activeTrack.id && (
                  <span className={`font-bold ${quizResult.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {quizResult.passed
                      ? `Passed (${quizResult.score}/${quizResult.total})! Certificate unlocked.`
                      : `Scored ${quizResult.score}/${quizResult.total} — review explanations and retry!`}
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
