import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  GraduationCap,
  Link2,
  PlayCircle,
  Search,
  Trash2,
} from 'lucide-react';
import {
  TUTORIAL_VIDEO_COURSES,
  type TutorialVideoCourse,
} from '../../data/sectionTutorials';
import type { NavSectionId } from '../../types/market';
import { InteractiveTutorialPlayer } from '../Tutorials/InteractiveTutorialPlayer';
import { AcademyTrackPanel } from '../Academy/AcademyTrackPanel';

interface TutorialsViewProps {
  onNavigateSection: (section: NavSectionId) => void;
}

const COMPLETED_STORAGE_KEY = 'indus_tutorial_completed_v1';
const CUSTOM_VIDEOS_STORAGE_KEY = 'indus_tutorial_custom_videos_v1';

const TRACK_FILTERS: Array<'All' | TutorialVideoCourse['track']> = [
  'All',
  'Intraday & F&O',
  'Quant & Auto-Pilot',
  'Swing & VGM',
  'Setup & Brokers',
];

function loadCompleted(): string[] {
  try {
    const raw = localStorage.getItem(COMPLETED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function loadCustomVideos(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CUSTOM_VIDEOS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const TutorialsView: React.FC<TutorialsViewProps> = ({ onNavigateSection }) => {
  const [academyTab, setAcademyTab] = useState<'COURSES' | 'VIDEOS'>('COURSES');
  const [selectedId, setSelectedId] = useState<string>(TUTORIAL_VIDEO_COURSES[0].id);
  const [trackFilter, setTrackFilter] = useState<'All' | TutorialVideoCourse['track']>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [completedIds, setCompletedIds] = useState<string[]>(loadCompleted);
  const [customVideos, setCustomVideos] = useState<Record<string, string>>(loadCustomVideos);
  const [urlDraft, setUrlDraft] = useState<string>(() => loadCustomVideos()[TUTORIAL_VIDEO_COURSES[0].id] ?? '');
  const [showUrlBar, setShowUrlBar] = useState(false);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return TUTORIAL_VIDEO_COURSES.filter((c) => {
      if (trackFilter !== 'All' && c.track !== trackFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.chapters.some(
          (ch) => ch.title.toLowerCase().includes(q) || ch.caption.toLowerCase().includes(q)
        )
      );
    });
  }, [searchQuery, trackFilter]);

  const activeCourse = useMemo(
    () => TUTORIAL_VIDEO_COURSES.find((c) => c.id === selectedId) ?? TUTORIAL_VIDEO_COURSES[0],
    [selectedId]
  );

  const selectCourse = (course: TutorialVideoCourse) => {
    setSelectedId(course.id);
    setUrlDraft(customVideos[course.id] ?? '');
  };

  const toggleCompleted = (courseId: string, forceComplete?: boolean) => {
    setCompletedIds((prev) => {
      const exists = prev.includes(courseId);
      const next = forceComplete
        ? exists
          ? prev
          : [...prev, courseId]
        : exists
        ? prev.filter((id) => id !== courseId)
        : [...prev, courseId];
      try {
        localStorage.setItem(COMPLETED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const saveCustomVideo = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = urlDraft.trim();
    const next = { ...customVideos };
    if (cleaned) {
      next[activeCourse.id] = cleaned;
    } else {
      delete next[activeCourse.id];
    }
    setCustomVideos(next);
    try {
      localStorage.setItem(CUSTOM_VIDEOS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    setShowUrlBar(false);
  };

  const clearCustomVideo = () => {
    setUrlDraft('');
    const next = { ...customVideos };
    delete next[activeCourse.id];
    setCustomVideos(next);
    try {
      localStorage.setItem(CUSTOM_VIDEOS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const completionPct = Math.round(
    (completedIds.length / Math.max(1, TUTORIAL_VIDEO_COURSES.length)) * 100
  );
  const isCompleted = completedIds.includes(activeCourse.id);

  return (
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-surface)] px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-400">
            <GraduationCap className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight">
              VectorEdge Academy &amp; Courses
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Structured courses with quizzes, certificates &amp; live desk deep-links — plus 10 studio narrated walkthroughs.
            </p>
          </div>
        </div>

        {/* Overall Progress */}
        <div className="min-w-[220px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-primary)] px-3.5 py-2.5">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-[var(--text-secondary)]">Academy Progress</span>
            <span className="font-mono font-semibold text-sky-400">
              {completedIds.length}/{TUTORIAL_VIDEO_COURSES.length} ({completionPct}%)
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
            <div
              className="h-full bg-sky-400 transition-all duration-300"
              style={{ width: `${completionPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Top Mode Toggle: Structured Courses vs Video Walkthroughs */}
      <div className="inline-flex rounded-lg border border-[var(--border-primary)] bg-[var(--bg-surface)] p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setAcademyTab('COURSES')}
          className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
            academyTab === 'COURSES'
              ? 'bg-sky-500 text-white'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Structured Courses &amp; Quizzes
        </button>
        <button
          type="button"
          onClick={() => setAcademyTab('VIDEOS')}
          className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
            academyTab === 'VIDEOS'
              ? 'bg-sky-500 text-white'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Video Walkthroughs ({TUTORIAL_VIDEO_COURSES.length})
        </button>
      </div>

      {academyTab === 'COURSES' ? (
        <AcademyTrackPanel onJumpToSection={onNavigateSection} />
      ) : (
      /* 2-Pane Academy */
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Player + Course Details */}
        <div className="xl:col-span-8 space-y-4">
          <InteractiveTutorialPlayer
            course={activeCourse}
            customVideoUrl={customVideos[activeCourse.id]}
            onPlaybackComplete={(id) => toggleCompleted(id, true)}
          />

          {/* Action & Metadata Card */}
          <div className="rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-500/15 text-sky-400 border border-sky-400/30">
                    {activeCourse.track}
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-primary)]">
                    {activeCourse.difficulty}
                  </span>
                  <span className="text-xs font-mono text-[var(--text-secondary)]">
                    {activeCourse.durationLabel}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                  {activeCourse.title}
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
                  {activeCourse.subtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleCompleted(activeCourse.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    isCompleted
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Circle className="w-4 h-4" />
                  )}
                  {isCompleted ? 'Completed' : 'Mark Complete'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowUrlBar((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-primary)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {customVideos[activeCourse.id] ? 'Edit Video URL' : 'Attach Video URL'}
                </button>

                <button
                  type="button"
                  onClick={() => onNavigateSection(activeCourse.targetSection)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors"
                >
                  Try This Feature Live
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {showUrlBar && (
              <form
                onSubmit={saveCustomVideo}
                className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[var(--border-primary)]"
              >
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="Paste YouTube, Loom, or direct .mp4 URL for this lesson..."
                  className="flex-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-primary)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-sky-400"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                  >
                    Save Link
                  </button>
                  {customVideos[activeCourse.id] && (
                    <button
                      type="button"
                      onClick={clearCustomVideo}
                      className="p-2 rounded-xl border border-rose-500/40 text-rose-400 hover:bg-rose-500/10"
                      title="Remove custom video"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </form>
            )}

            {/* Chapter Breakdown */}
            <div className="pt-3 border-t border-[var(--border-primary)] space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                What&apos;s in this lesson ({activeCourse.chapters.length} chapters)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {activeCourse.chapters.map((ch, idx) => (
                  <div
                    key={ch.title}
                    className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-elevated)] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-sky-400">
                      <span>Beat {idx + 1}: {ch.title}</span>
                      <span className="font-mono text-[var(--text-secondary)]">
                        {Math.floor(ch.timeSec / 60)}:{(ch.timeSec % 60).toString().padStart(2, '0')}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {ch.caption}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Course Playlist */}
        <div className="xl:col-span-4 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search lessons or chapters..."
              className="w-full rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-primary)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-sky-400"
            />
          </div>

          {/* Track Filter Pills */}
          <div className="flex flex-wrap gap-1.5">
            {TRACK_FILTERS.map((track) => {
              const active = trackFilter === track;
              return (
                <button
                  key={track}
                  type="button"
                  onClick={() => setTrackFilter(track)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                    active
                      ? 'bg-sky-500/15 text-sky-400 border-sky-400/50'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {track}
                </button>
              );
            })}
          </div>

          {/* Course List */}
          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {filteredCourses.map((course) => {
              const isSelected = course.id === activeCourse.id;
              const done = completedIds.includes(course.id);
              const hasCustom = Boolean(customVideos[course.id]);

              return (
                <button
                  key={course.id}
                  type="button"
                  onClick={() => selectCourse(course)}
                  className={`w-full text-left rounded-xl p-3 border transition-all ${
                    isSelected
                      ? 'bg-sky-500/10 border-sky-400/60 shadow-sm'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-primary)] hover:border-sky-400/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`mt-0.5 shrink-0 ${
                          isSelected ? 'text-sky-400' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <PlayCircle className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap text-xs font-bold text-[var(--text-primary)] leading-snug">
                          <span>{course.title}</span>
                          {course.isNew && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border border-emerald-600/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              NEW
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] line-clamp-2 mt-0.5">
                          {course.subtitle}
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 text-[10px] font-mono text-[var(--text-secondary)]">
                          <span>{course.durationLabel}</span>
                          <span>•</span>
                          <span>{course.chapters.length} chapters</span>
                          {hasCustom && (
                            <>
                              <span>•</span>
                              <span className="text-sky-400">Custom Video</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {done && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                  </div>
                </button>
              );
            })}

            {filteredCourses.length === 0 && (
              <div className="text-center py-8 text-xs text-[var(--text-secondary)]">
                No tutorials match &ldquo;{searchQuery}&rdquo;.
              </div>
            )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
