import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  KeyRound,
  Loader2,
  LocateFixed,
  Mic,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  apiAiCompanionAsk,
  apiAiCompanionSummarize,
  apiFetchSubtitleJson,
  apiListenWhisperProgress,
  apiTranscribeVideoAudio,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { ToggleSwitch } from "./ui/ToggleSwitch";
import type {
  AiCompanionChatMessage,
  AiCompanionSummarizeResponse,
  DanmakuItem,
  ProxyInfo,
  SubtitleCue,
  SubtitleMeta,
  VideoDetailData,
  ViewPointChapter,
  WhisperTranscribeProgressEvent,
  WhisperTranscriptResult,
} from "../types/bilibili";
import { WHISPER_TRACK_LAN, getWhisperConfigStatus } from "../utils/whisper";
import { humanizeBiliError } from "../utils/biliError";
import { classifyCoreLang, findActiveCueBinary } from "../utils/subtitles";
import {
  exportSubtitlesToSrt,
  exportSubtitlesToTxt,
  filterSubtitleCues,
  formatTxtTimestamp,
  isAiCompanionConfigured,
  parseTimestampAnchors,
  sanitizeExportFilename,
  selectHighlightDanmakus,
  splitTextByKeyword,
  triggerTextFileDownload,
} from "../utils/transcriptExport";
import {
  MAX_VIDEO_NOTE_CONTENT_LEN,
  formatVideoNotesMarkdown,
  getVideoNotesForVideo,
} from "../utils/videoNotes";

type PanelTab = "transcript" | "ai" | "notes";

const MAX_QUESTION_LEN = 500;
const QUICK_QUESTIONS = [
  "提炼核心干货",
  "有哪些容易忽略的前提/争议？",
  "梳理关键步骤与时间节点",
];

interface Props {
  video: VideoDetailData;
  activeCid: number;
  currentPage?: number;
  openNotesSignal?: number;
  subtitles?: SubtitleMeta[];
  chapters?: ViewPointChapter[];
  danmakus?: DanmakuItem[];
  officialAiSummary?: string;
  currentTime?: number;
  subtitleSnapshotRef?: React.MutableRefObject<
    (() => { langLabel: string; cues: SubtitleCue[] } | null) | null
  >;
  proxyInfo?: ProxyInfo | null;
  onSeekToTime?: (secs: number) => void;
  onWhisperTranscriptReady?: (result: WhisperTranscriptResult) => void;
}

function pickPreferredSubtitleTrack(subtitles: SubtitleMeta[]): SubtitleMeta | null {
  if (!subtitles.length) return null;
  const zh = subtitles.find((s) => classifyCoreLang(s.lan) === "zh");
  return zh || subtitles[0];
}

function formatFriendlyError(raw: unknown): string {
  const friendly = humanizeBiliError(raw);
  const text = (friendly.message || "请求失败，请稍后重试").trim();
  return text.length > 260 ? `${text.slice(0, 260)}...` : text;
}

export const VideoTranscriptAiPanel: React.FC<Props> = ({
  video,
  activeCid,
  currentPage = 1,
  openNotesSignal = 0,
  subtitles = [],
  chapters = [],
  danmakus = [],
  officialAiSummary,
  currentTime = 0,
  subtitleSnapshotRef,
  proxyInfo = null,
  onSeekToTime,
  onWhisperTranscriptReady,
}) => {
  const { push } = useNavStore();
  const { showToast } = useAppStore();
  const {
    data: localData,
    updateSettings,
    addVideoNote,
    updateVideoNote,
    deleteVideoNote,
    clearVideoNotesForVideo,
  } = useLocalStore();
  const mockMode = localData.settings.mockMode;
  const aiCompanionEnabled = localData.settings.aiCompanionEnabled !== false;

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PanelTab>("transcript");

  // 字幕加载与切换状态
  const [selectedUrl, setSelectedUrl] = useState<string>("");
  const [activeTrackLabel, setActiveTrackLabel] = useState<string>("");
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const trackCacheRef = useRef<Map<string, SubtitleCue[]>>(new Map());
  const usedSnapshotRef = useRef(false);

  // 文稿搜索、跟随与导出
  const [searchKeyword, setSearchKeyword] = useState("");
  const [autoFollow, setAutoFollow] = useState(true);
  const [copiedFull, setCopiedFull] = useState(false);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const activeCueElRef = useRef<HTMLButtonElement>(null);
  const isProgrammaticScrollRef = useRef(false);

  // BYOK AI 伴读状态
  const [summaryData, setSummaryData] = useState<AiCompanionSummarizeResponse | null>(null);
  const [summaryPending, setSummaryPending] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<AiCompanionChatMessage[]>([]);
  const [questionInput, setQuestionInput] = useState("");
  const [askPending, setAskPending] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Whisper 语音转写状态
  const [whisperPending, setWhisperPending] = useState(false);
  const [whisperProgress, setWhisperProgress] = useState<WhisperTranscribeProgressEvent | null>(null);
  const [whisperError, setWhisperError] = useState<string | null>(null);
  const [whisperShowSettingsGuide, setWhisperShowSettingsGuide] = useState(false);
  // 记录当前激活的视频与分 P，防止异步转写/字幕请求返回时串视频污染状态
  const activeTargetRef = useRef<{ bvid: string; cid: number }>({
    bvid: video.bvid,
    cid: activeCid,
  });
  activeTargetRef.current = { bvid: video.bvid, cid: activeCid };

  // 时间轴笔记 / 书签状态
  const [noteInput, setNoteInput] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState("");
  const [includeAiInExport, setIncludeAiInExport] = useState(true);
  const [confirmClearNotes, setConfirmClearNotes] = useState(false);
  const [copiedNotesMd, setCopiedNotesMd] = useState(false);
  const noteInputRef = useRef<HTMLInputElement>(null);
  const lastNotesSignalRef = useRef<number>(openNotesSignal);

  const currentVideoNotes = useMemo(
    () => getVideoNotesForVideo(localData.videoNotes || [], video.bvid, activeCid),
    [localData.videoNotes, video.bvid, activeCid]
  );
  const allVideoNotesCount = useMemo(
    () => (localData.videoNotes || []).filter((n) => n.bvid === video.bvid).length,
    [localData.videoNotes, video.bvid]
  );

  // 响应播放器「去写备注」快捷信号：展开面板并切换到「笔记书签」Tab
  useEffect(() => {
    if (openNotesSignal > 0 && openNotesSignal !== lastNotesSignalRef.current) {
      lastNotesSignalRef.current = openNotesSignal;
      setOpen(true);
      setActiveTab("notes");
      requestAnimationFrame(() => noteInputRef.current?.focus());
    }
  }, [openNotesSignal]);

  const aiConfigured = useMemo(
    () =>
      isAiCompanionConfigured(
        localData.settings.subtitleTranslateBaseUrl,
        localData.settings.subtitleTranslateApiKey
      ),
    [localData.settings.subtitleTranslateBaseUrl, localData.settings.subtitleTranslateApiKey]
  );

  const whisperStatus = useMemo(
    () => getWhisperConfigStatus(localData.settings),
    [
      localData.settings.subtitleTranslateBaseUrl,
      localData.settings.subtitleTranslateApiKey,
      localData.settings.whisperBaseUrl,
      localData.settings.whisperApiKey,
    ]
  );

  const whisperTrack = useMemo(
    () => subtitles.find((s) => s.isWhisper || s.lan === WHISPER_TRACK_LAN) || null,
    [subtitles]
  );

  const hasOfficialSubtitles = useMemo(
    () => subtitles.some((s) => !s.isWhisper && s.lan !== WHISPER_TRACK_LAN),
    [subtitles]
  );

  // 切换视频或分 P 时重置局部状态与缓存
  useEffect(() => {
    trackCacheRef.current.clear();
    usedSnapshotRef.current = false;
    setSelectedUrl("");
    setActiveTrackLabel("");
    setCues([]);
    setSubLoading(false);
    setSubError(null);
    setSearchKeyword("");
    setAutoFollow(true);
    setCopiedFull(false);
    setSummaryData(null);
    setSummaryPending(false);
    setSummaryError(null);
    setChatHistory([]);
    setQuestionInput("");
    setAskPending(false);
    setAskError(null);
    setNoteInput("");
    setEditingNoteId(null);
    setEditingNoteDraft("");
    setConfirmClearNotes(false);
    setCopiedNotesMd(false);
    setWhisperPending(false);
    setWhisperProgress(null);
    setWhisperError(null);
    setWhisperShowSettingsGuide(false);
  }, [video.bvid, activeCid]);

  // 订阅 Whisper 语音转写实时进度事件
  useEffect(() => {
    let disposed = false;
    let unlistenFn: (() => void) | null = null;
    void apiListenWhisperProgress((evt) => {
      if (disposed || evt.bvid !== video.bvid || evt.cid !== activeCid) return;
      setWhisperProgress(evt);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenFn = fn;
    });
    return () => {
      disposed = true;
      if (unlistenFn) unlistenFn();
    };
  }, [video.bvid, activeCid]);

  // 切到已有官方软字幕的视频或分 P 时清理遗留 Whisper 错误引导
  useEffect(() => {
    if (hasOfficialSubtitles && !whisperPending) {
      setWhisperError(null);
      setWhisperShowSettingsGuide(false);
      setWhisperProgress(null);
    }
  }, [hasOfficialSubtitles, whisperPending]);

  const loadSubtitleTrack = useCallback(
    async (track: SubtitleMeta): Promise<SubtitleCue[]> => {
      const reqBvid = video.bvid;
      const reqCid = activeCid;
      if (track.cues && track.cues.length > 0) {
        setSelectedUrl(track.subtitle_url);
        setActiveTrackLabel(track.lan_doc);
        setCues(track.cues);
        setSubError(null);
        return track.cues;
      }
      const cached = trackCacheRef.current.get(track.subtitle_url);
      if (cached) {
        setSelectedUrl(track.subtitle_url);
        setActiveTrackLabel(track.lan_doc);
        setCues(cached);
        setSubError(null);
        return cached;
      }
      setSubLoading(true);
      setSubError(null);
      setSelectedUrl(track.subtitle_url);
      setActiveTrackLabel(track.lan_doc);
      try {
        const fetched = await apiFetchSubtitleJson(track.subtitle_url, proxyInfo, mockMode);
        if (
          activeTargetRef.current.bvid !== reqBvid ||
          activeTargetRef.current.cid !== reqCid
        ) {
          return [];
        }
        trackCacheRef.current.set(track.subtitle_url, fetched);
        setCues(fetched);
        if (fetched.length === 0) {
          setSubError("当前字幕轨道内容为空");
        }
        return fetched;
      } catch (err) {
        if (
          activeTargetRef.current.bvid !== reqBvid ||
          activeTargetRef.current.cid !== reqCid
        ) {
          return [];
        }
        setSubError(formatFriendlyError(err));
        setCues([]);
        return [];
      } finally {
        if (
          activeTargetRef.current.bvid === reqBvid &&
          activeTargetRef.current.cid === reqCid
        ) {
          setSubLoading(false);
        }
      }
    },
    [video.bvid, activeCid, proxyInfo, mockMode]
  );

  // 展开面板时按需获取字幕（优先读取播放器快照，无快照再按需请求接口）
  const ensureSubtitlesLoaded = useCallback(async (): Promise<SubtitleCue[]> => {
    if (cues.length > 0) return cues;
    const snap = subtitleSnapshotRef?.current?.();
    if (snap && snap.cues.length > 0) {
      usedSnapshotRef.current = true;
      setActiveTrackLabel(snap.langLabel);
      setCues(snap.cues);
      setSubError(null);
      const matched = subtitles.find((s) => s.lan_doc === snap.langLabel);
      if (matched) setSelectedUrl(matched.subtitle_url);
      return snap.cues;
    }
    const preferred =
      subtitles.find((s) => s.subtitle_url === selectedUrl) ||
      pickPreferredSubtitleTrack(subtitles);
    if (!preferred) {
      setSubError(null);
      return [];
    }
    return await loadSubtitleTrack(preferred);
  }, [cues, subtitleSnapshotRef, subtitles, selectedUrl, loadSubtitleTrack]);

  useEffect(() => {
    if (!open || cues.length > 0 || subLoading) return;
    void ensureSubtitlesLoaded();
  }, [open, cues.length, subLoading, subtitles.length, ensureSubtitlesLoaded]);

  // 活跃字幕句匹配
  const activeCue = useMemo(() => findActiveCueBinary(cues, currentTime), [cues, currentTime]);
  const filteredItems = useMemo(
    () => filterSubtitleCues(cues, searchKeyword),
    [cues, searchKeyword]
  );

  // 自动跟随当前播放句（仅操作文稿内部滚动容器）
  useEffect(() => {
    if (!open || activeTab !== "transcript" || !autoFollow || searchKeyword.trim()) return;
    const container = listScrollRef.current;
    const activeEl = activeCueElRef.current;
    if (!container || !activeEl) return;
    const cRect = container.getBoundingClientRect();
    const eRect = activeEl.getBoundingClientRect();
    const targetTop =
      eRect.top - cRect.top + container.scrollTop - container.clientHeight / 2 + eRect.height / 2;
    const nextTop = Math.max(0, targetTop);
    if (Math.abs(nextTop - container.scrollTop) < 8) return;
    isProgrammaticScrollRef.current = true;
    container.scrollTo({ top: nextTop, behavior: "smooth" });
    const timer = setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 320);
    return () => clearTimeout(timer);
  }, [activeCue?.from, activeCue?.content, open, activeTab, autoFollow, searchKeyword]);

  // 对话更新后滚到底部
  useEffect(() => {
    if (!open || activeTab !== "ai") return;
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatHistory.length, askPending, open, activeTab]);

  const handleManualUserInteractScroll = () => {
    if (autoFollow && !isProgrammaticScrollRef.current) {
      setAutoFollow(false);
    }
  };

  const handleSelectTab = (tab: PanelTab) => {
    if (open && activeTab === tab) {
      setOpen(false);
      return;
    }
    setActiveTab(tab);
    setOpen(true);
  };

  const handleCopyFullText = async () => {
    if (!cues.length) {
      showToast("暂无可复制的字幕内容", "info");
      return;
    }
    const text = exportSubtitlesToTxt(cues);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFull(true);
      showToast(`已复制全文（${cues.length} 条）`, "success");
      setTimeout(() => setCopiedFull(false), 1800);
    } catch {
      showToast("复制失败，请检查剪贴板权限", "error");
    }
  };

  const handleExportFile = (ext: "srt" | "txt") => {
    if (!cues.length) {
      showToast("暂无可导出的字幕内容", "info");
      return;
    }
    const baseName = sanitizeExportFilename(`${video.title}_${video.bvid}`);
    const content = ext === "srt" ? exportSubtitlesToSrt(cues) : exportSubtitlesToTxt(cues);
    const mime =
      ext === "srt" ? "application/x-subrip;charset=utf-8" : "text/plain;charset=utf-8";
    triggerTextFileDownload(`${baseName}.${ext}`, content, mime);
    showToast(`已导出 .${ext} 文稿`, "success");
  };

  const handleSaveQuickNote = () => {
    const saved = addVideoNote({
      bvid: video.bvid,
      cid: activeCid,
      page: currentPage,
      videoTitle: video.title,
      pic: video.pic,
      ownerName: video.owner.name,
      timeSec: currentTime,
      content: noteInput,
    });
    setNoteInput("");
    showToast(
      saved.content
        ? `已在 ${formatTxtTimestamp(saved.timeSec)} 保存笔记`
        : `已在 ${formatTxtTimestamp(saved.timeSec)} 添加时间书签`,
      "success"
    );
  };

  const handleCommitEditNote = (id: string) => {
    if (updateVideoNote(id, editingNoteDraft)) {
      showToast("已更新笔记内容", "success");
    }
    setEditingNoteId(null);
    setEditingNoteDraft("");
  };

  const buildNotesMarkdown = () => {
    const aiMd =
      includeAiInExport && summaryData?.summaryMarkdown
        ? summaryData.summaryMarkdown
        : undefined;
    return formatVideoNotesMarkdown(
      { bvid: video.bvid, title: video.title, ownerName: video.owner.name },
      currentVideoNotes,
      aiMd
    );
  };

  const handleCopyNotesMarkdown = async () => {
    if (currentVideoNotes.length === 0 && !(includeAiInExport && summaryData?.summaryMarkdown)) {
      showToast("暂无可复制的笔记或总结", "info");
      return;
    }
    try {
      await navigator.clipboard.writeText(buildNotesMarkdown());
      setCopiedNotesMd(true);
      showToast("已复制 Markdown 笔记", "success");
      setTimeout(() => setCopiedNotesMd(false), 1800);
    } catch {
      showToast("复制失败，请检查剪贴板权限", "error");
    }
  };

  const handleExportNotesMarkdown = () => {
    if (currentVideoNotes.length === 0 && !(includeAiInExport && summaryData?.summaryMarkdown)) {
      showToast("暂无可导出的笔记或总结", "info");
      return;
    }
    const baseName = sanitizeExportFilename(`${video.title}_${video.bvid}_notes`);
    triggerTextFileDownload(`${baseName}.md`, buildNotesMarkdown(), "text/markdown;charset=utf-8");
    showToast("已导出 .md 笔记", "success");
  };

  const handleOpenAiSettings = () => {
    push({
      page: "settings",
      settingsSection: "ai-translate",
      title: "设置",
    });
  };

  const handleWhisperTranscribe = async (forceRefresh = false) => {
    if (whisperPending) return;
    if (!whisperStatus.configured) {
      setWhisperError("尚未配置语音转写 API Key（且非本机无 Key 回环地址），请先完成配置。");
      setWhisperShowSettingsGuide(true);
      showToast("请先在「设置 → AI 接口配置」中填写 API Key", "info");
      return;
    }
    const reqBvid = video.bvid;
    const reqCid = activeCid;
    setWhisperPending(true);
    setWhisperError(null);
    setWhisperShowSettingsGuide(false);
    setWhisperProgress({
      bvid: reqBvid,
      cid: reqCid,
      stage: "downloading",
      progress: 5,
      message: "正在准备语音转写...",
    });
    try {
      const res = await apiTranscribeVideoAudio(
        reqBvid,
        reqCid,
        forceRefresh,
        mockMode,
        whisperStatus.configured
      );
      const stillCurrent =
        activeTargetRef.current.bvid === reqBvid &&
        activeTargetRef.current.cid === reqCid;
      if (!stillCurrent) return;
      onWhisperTranscriptReady?.(res);
      setSelectedUrl(`whisper://${res.bvid}/${res.cid}`);
      setActiveTrackLabel(res.fromCache ? "AI 语音转写 (本地缓存)" : "AI 语音转写");
      setCues(res.cues);
      setSubError(null);
      if (summaryData?.sourceMode === "metadata_fallback") {
        setSummaryData(null);
      }
      showToast(
        res.fromCache
          ? `已加载本地转写缓存（${res.cues.length} 条）`
          : `语音转写完成，共生成 ${res.cues.length} 条字幕`,
        "success"
      );
    } catch (err) {
      const stillCurrent =
        activeTargetRef.current.bvid === reqBvid &&
        activeTargetRef.current.cid === reqCid;
      if (!stillCurrent) return;
      const rawText = err instanceof Error ? err.message : String(err ?? "");
      const msg = formatFriendlyError(err);
      setWhisperError(msg);
      const shouldGuide = (text: string) =>
        text.includes("WHISPER_NO_API_KEY") ||
        text.includes("尚未配置") ||
        text.includes("WHISPER_UNSUPPORTED_ENDPOINT") ||
        text.includes("/audio/transcriptions") ||
        text.includes("单独填写");
      if (shouldGuide(rawText) || shouldGuide(msg)) {
        setWhisperShowSettingsGuide(true);
      }
      showToast(msg, "error");
    } finally {
      if (
        activeTargetRef.current.bvid === reqBvid &&
        activeTargetRef.current.cid === reqCid
      ) {
        setWhisperPending(false);
      }
    }
  };

  const isNoSubtitleFallback = useMemo(
    () =>
      (cues.length === 0 && subtitles.length === 0) ||
      (cues.length === 0 && summaryData?.sourceMode === "metadata_fallback"),
    [cues.length, subtitles.length, summaryData?.sourceMode]
  );

  const buildFallbackPayload = useCallback(() => {
    const cleanChapters = (chapters || []).slice(0, 40).map((c) => ({
      from: Number.isFinite(c.from) ? c.from : 0,
      to: Number.isFinite(c.to) ? c.to : 0,
      content: (c.content ?? "").trim(),
    }));
    return {
      desc: (video.desc ?? "").trim(),
      chapters: cleanChapters,
      danmakuHighlights: selectHighlightDanmakus(danmakus, 60),
      officialAiSummary,
    };
  }, [video.desc, chapters, danmakus, officialAiSummary]);

  const handleSummarize = async (forceRefresh = false) => {
    if (summaryPending || !aiCompanionEnabled) return;
    if (!aiConfigured) {
      setSummaryError("未配置 API Key，请前往「设置 → AI 接口配置」完成配置");
      return;
    }
    setSummaryPending(true);
    setSummaryError(null);
    try {
      const targetCues = await ensureSubtitlesLoaded();
      const fallback = targetCues.length === 0 ? buildFallbackPayload() : undefined;
      const res = await apiAiCompanionSummarize(
        {
          bvid: video.bvid,
          cid: activeCid,
          title: video.title,
          upName: video.owner.name,
          durationSec: video.duration,
          cues: targetCues,
          forceRefresh,
          ...(fallback || {}),
        },
        mockMode,
        aiConfigured,
        aiCompanionEnabled
      );
      setSummaryData(res);
    } catch (err) {
      setSummaryError(formatFriendlyError(err));
    } finally {
      setSummaryPending(false);
    }
  };

  const handleAsk = async (rawQuestion?: string) => {
    const q = (rawQuestion ?? questionInput).trim();
    if (askPending || !aiCompanionEnabled) return;
    if (!aiConfigured) {
      setAskError("未配置 API Key，请前往「设置 → AI 接口配置」完成配置");
      return;
    }
    if (!q) {
      showToast("请输入想追问的问题", "info");
      return;
    }
    if (q.length > MAX_QUESTION_LEN) {
      setAskError(`问题长度不能超过 ${MAX_QUESTION_LEN} 个字符`);
      return;
    }

    setAskPending(true);
    setAskError(null);
    const prevHistory = chatHistory;
    setChatHistory((prev) => [...prev, { role: "user", content: q }]);
    if (!rawQuestion) setQuestionInput("");

    try {
      const targetCues = await ensureSubtitlesLoaded();
      const fallback = targetCues.length === 0 ? buildFallbackPayload() : undefined;
      const res = await apiAiCompanionAsk(
        {
          bvid: video.bvid,
          cid: activeCid,
          title: video.title,
          upName: video.owner.name,
          durationSec: video.duration,
          cues: targetCues,
          history: prevHistory,
          question: q,
          ...(fallback || {}),
        },
        mockMode,
        aiConfigured,
        aiCompanionEnabled
      );
      setChatHistory((prev) => [...prev, { role: "assistant", content: res.answer }]);
    } catch (err) {
      setChatHistory(prevHistory);
      setAskError(formatFriendlyError(err));
    } finally {
      setAskPending(false);
    }
  };

  // 将文本内的 `[mm:ss]` / `HH:MM:SS` 渲染为可点击跳播胶囊
  const renderRichTextWithAnchors = (text: string) => {
    return text.split("\n").map((line, lineIdx) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) {
        return <div key={lineIdx} className="h-1.5" />;
      }
      const tokens = parseTimestampAnchors(line);
      return (
        <div key={lineIdx} className="leading-relaxed break-words">
          {tokens.map((tok, tokIdx) => {
            if (tok.type === "timestamp" && typeof tok.seconds === "number") {
              return (
                <button
                  key={tokIdx}
                  type="button"
                  onClick={() => onSeekToTime?.(tok.seconds!)}
                  title={`跳播至 ${tok.value}`}
                  className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] hover:underline font-mono text-[10px] font-semibold tabular-nums align-baseline"
                >
                  {tok.value}
                </button>
              );
            }
            // 处理基础 **粗体** 强调，不依赖 dangerouslySetInnerHTML
            const segments = tok.value.split(/(\*\*[^*]+\*\*)/g);
            return (
              <React.Fragment key={tokIdx}>
                {segments.map((seg, sIdx) =>
                  seg.startsWith("**") && seg.endsWith("**") && seg.length > 4 ? (
                    <strong key={sIdx} className="font-semibold text-[var(--text-primary)]">
                      {seg.slice(2, -2)}
                    </strong>
                  ) : (
                    <React.Fragment key={sIdx}>{seg}</React.Fragment>
                  )
                )}
              </React.Fragment>
            );
          })}
        </div>
      );
    });
  };

  const renderHighlightedCue = (text: string) => {
    const parts = splitTextByKeyword(text, searchKeyword);
    return parts.map((p, idx) =>
      p.match ? (
        <mark
          key={idx}
          className="bg-[var(--accent-soft)] text-[var(--accent)] rounded px-0.5 font-medium"
        >
          {p.text}
        </mark>
      ) : (
        <React.Fragment key={idx}>{p.text}</React.Fragment>
      )
    );
  };

  return (
    <div
      data-testid="transcript-ai-panel"
      className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden"
    >
      {/* 顶栏三标签 + 折叠切换 */}
      <div className="px-2 py-1.5 flex items-center justify-between gap-1 bg-[var(--bg-surface)]">
        <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto">
          <button
            type="button"
            data-testid="tab-transcript"
            onClick={() => handleSelectTab("transcript")}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
              open && activeTab === "transcript"
                ? "bg-[var(--bg-elevated)] text-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>字幕文稿</span>
            {cues.length > 0 && (
              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                ({cues.length})
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="tab-ai-companion"
            onClick={() => handleSelectTab("ai")}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
              open && activeTab === "ai"
                ? "bg-[var(--bg-elevated)] text-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Bot className="w-3.5 h-3.5 shrink-0" />
            <span>AI 伴读</span>
          </button>

          <button
            type="button"
            data-testid="tab-video-notes"
            onClick={() => handleSelectTab("notes")}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
              open && activeTab === "notes"
                ? "bg-[var(--bg-elevated)] text-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Bookmark className="w-3.5 h-3.5 shrink-0" />
            <span>笔记书签</span>
            {currentVideoNotes.length > 0 && (
              <span className="px-1 py-px rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] tabular-nums leading-tight">
                {currentVideoNotes.length}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title={open ? "收起面板" : "展开面板"}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] shrink-0"
        >
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {open && activeTab === "transcript" && (
        <div className="border-t border-[var(--border-color)] p-2.5 space-y-2 bg-[var(--bg-surface)]">
          {/* 轨道切换与自动跟随 */}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
              {subtitles.length > 1 ? (
                subtitles.map((track) => {
                  const isActive =
                    selectedUrl === track.subtitle_url ||
                    (!selectedUrl && activeTrackLabel === track.lan_doc);
                  return (
                    <button
                      key={`${track.id}-${track.lan}`}
                      type="button"
                      onClick={() => void loadSubtitleTrack(track)}
                      className={`px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                        isActive
                          ? "border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--accent)] font-medium"
                          : "border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {track.lan_doc}
                    </button>
                  );
                })
              ) : (
                <span className="text-[var(--text-muted)] truncate">
                  {activeTrackLabel || (subtitles[0]?.lan_doc ?? "无字幕轨道")}
                </span>
              )}
              {whisperTrack && (
                <button
                  type="button"
                  data-testid="btn-whisper-retranscribe"
                  disabled={whisperPending}
                  onClick={() => void handleWhisperTranscribe(true)}
                  title="重新调用 Whisper 转写并覆盖本地缓存"
                  className="px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${whisperPending ? "animate-spin" : ""}`} />
                  <span>重新转写</span>
                </button>
              )}
              {!hasOfficialSubtitles && !whisperTrack && !whisperPending && cues.length === 0 && (
                <span className="sr-only">可发起语音转写</span>
              )}
            </div>

            <button
              type="button"
              data-testid="btn-transcript-follow"
              onClick={() => setAutoFollow((v) => !v)}
              title="播放时自动滚动高亮当前字幕句"
              className={`px-2 py-0.5 rounded-md border flex items-center gap-1 shrink-0 transition-colors ${
                autoFollow
                  ? "border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--accent)] font-medium"
                  : "border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <LocateFixed className="w-3 h-3" />
              <span>{autoFollow ? "跟随中" : "已暂停"}</span>
            </button>
          </div>

          {/* 关键词搜索框 */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="transcript-search-input"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜索字幕关键词..."
              className="w-full h-8 pl-8 pr-16 rounded-lg bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
            />
            {searchKeyword.trim() && (
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                  {filteredItems.length}/{cues.length}
                </span>
                <button
                  type="button"
                  onClick={() => setSearchKeyword("")}
                  title="清空搜索"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* 轻量操作按钮：复制全文 / 导出 .srt / 导出 .txt */}
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              disabled={!cues.length}
              onClick={() => void handleCopyFullText()}
              className="flex-1 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1 transition-colors"
            >
              {copiedFull ? (
                <>
                  <Check className="w-3 h-3 text-emerald-500" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>复制全文</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!cues.length}
              onClick={() => handleExportFile("srt")}
              className="flex-1 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1 transition-colors"
            >
              <Download className="w-3 h-3" />
              <span>导出 .srt</span>
            </button>
            <button
              type="button"
              disabled={!cues.length}
              onClick={() => handleExportFile("txt")}
              className="flex-1 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1 transition-colors"
            >
              <Download className="w-3 h-3" />
              <span>导出 .txt</span>
            </button>
          </div>

          {/* 字幕列表区 */}
          <div
            ref={listScrollRef}
            onWheel={handleManualUserInteractScroll}
            onTouchMove={handleManualUserInteractScroll}
            onPointerDown={handleManualUserInteractScroll}
            className="max-h-72 overflow-y-auto space-y-0.5 pr-1 bg-[var(--bg-surface)]"
          >
            {subLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                <span>正在加载字幕文稿...</span>
              </div>
            ) : subError ? (
              <div className="py-6 px-2 text-center text-xs text-[var(--text-muted)]">
                {subError}
              </div>
            ) : cues.length === 0 ? (
              <div className="py-5 px-2.5 text-center text-xs text-[var(--text-muted)] space-y-2.5 leading-relaxed">
                <div>当前视频暂无可用 CC / AI 字幕</div>
                <button
                  type="button"
                  data-testid="btn-whisper-transcribe"
                  disabled={whisperPending}
                  onClick={() => void handleWhisperTranscribe(false)}
                  className="mx-auto px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {whisperPending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>正在语音转写...</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      <span>AI 语音转写生成文稿</span>
                    </>
                  )}
                </button>

                {whisperPending && whisperProgress && (
                  <div
                    data-testid="whisper-progress-box"
                    className="text-left p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span className="truncate">{whisperProgress.message}</span>
                      <span className="tabular-nums shrink-0 ml-2">
                        {Math.round(Math.max(0, Math.min(100, whisperProgress.progress)))}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-300"
                        style={{
                          width: `${Math.max(4, Math.min(100, whisperProgress.progress))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {whisperError && (
                  <div
                    data-testid="whisper-error-box"
                    className="text-left p-2 rounded-lg border border-red-500/35 bg-[var(--bg-elevated)] text-red-500 text-[11px] space-y-1.5"
                  >
                    <div>{whisperError}</div>
                    {whisperShowSettingsGuide && (
                      <button
                        type="button"
                        data-testid="btn-whisper-go-settings"
                        onClick={handleOpenAiSettings}
                        className="px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--accent-foreground)] text-[11px] font-medium hover:bg-[var(--accent-hover)] transition-colors"
                      >
                        去「设置 → AI 接口配置」
                      </button>
                    )}
                  </div>
                )}

                <div className="text-[10.5px] text-[var(--text-muted)]">
                  仅在手动点击时按需提取音频转写；结果将自动缓存在本机并同步至播放器字幕层与 AI 伴读
                </div>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="py-6 px-2 text-center text-xs text-[var(--text-muted)]">
                未匹配到包含「{searchKeyword.trim()}」的字幕
              </div>
            ) : (
              filteredItems.map(({ cue, index }) => {
                const isActive =
                  activeCue !== null &&
                  activeCue.from === cue.from &&
                  activeCue.to === cue.to &&
                  activeCue.content === cue.content;
                return (
                  <button
                    key={`${index}-${cue.from}`}
                    ref={isActive ? activeCueElRef : undefined}
                    type="button"
                    onClick={() => onSeekToTime?.(cue.from)}
                    className={`w-full px-2 py-1.5 rounded-lg text-left flex items-start gap-2 text-xs transition-colors ${
                      isActive
                        ? "bg-[var(--bg-elevated)] text-[var(--accent)] font-medium"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span
                      className={`font-mono text-[10px] mt-0.5 shrink-0 tabular-nums ${
                        isActive ? "text-[var(--accent)]" : "text-[#00AEEC]"
                      }`}
                    >
                      {formatTxtTimestamp(cue.from)}
                    </span>
                    <span className="flex-1 leading-snug break-words">
                      {renderHighlightedCue(cue.content)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {open && activeTab === "ai" && (
        <div className="border-t border-[var(--border-color)] p-3 space-y-3 text-xs bg-[var(--bg-surface)]">
          {/* AI 伴读独立开关条（防误触烧 Token，随时暂停/恢复） */}
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)]">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[var(--text-primary)]">
                应用内 AI 伴读
              </div>
              <div className="text-[10px] text-[var(--text-muted)] truncate">
                {aiCompanionEnabled ? "仅手动点击触发，不自动请求" : "已暂停 · 零 Token 消耗"}
              </div>
            </div>
            <ToggleSwitch
              size="sm"
              testId="panel-toggle-ai-companion"
              checked={aiCompanionEnabled}
              ariaLabel="应用内 AI 伴读开关"
              onChange={(checked) => updateSettings({ aiCompanionEnabled: checked })}
            />
          </div>

          {!aiCompanionEnabled ? (
            <div
              data-testid="ai-companion-disabled"
              className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] space-y-2.5 text-center"
            >
              <div className="font-semibold text-[var(--text-primary)]">
                AI 伴读已关闭 · 零 Token 消耗
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                已前后端双重拦截所有伴读总结与追问请求，避免误触消耗额度。
              </p>
              <button
                type="button"
                onClick={() => updateSettings({ aiCompanionEnabled: true })}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold transition-colors"
              >
                开启 AI 伴读
              </button>
            </div>
          ) : !aiConfigured ? (
            <div
              data-testid="ai-companion-unconfigured"
              className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] space-y-2.5 text-center"
            >
              <div className="w-9 h-9 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] mx-auto flex items-center justify-center text-[var(--accent)]">
                <KeyRound className="w-4 h-4" />
              </div>
              <div className="font-semibold text-[var(--text-primary)]">
                未配置 AI 服务（BYOK）
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                默认零联网。应用内伴读直接复用「设置 → AI 接口配置」中本地 DPAPI 加密保存的 Base URL、API Key 与模型。
              </p>
              <button
                type="button"
                data-testid="btn-go-ai-settings"
                onClick={handleOpenAiSettings}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold transition-colors"
              >
                去配置 API Key
              </button>
            </div>
          ) : (
            <>
              {isNoSubtitleFallback && (
                <div
                  data-testid="ai-companion-fallback-badge"
                  className="px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] leading-snug"
                >
                  非逐字字幕模式 · 基于简介 / 章节 / 高能弹幕概览生成
                </div>
              )}

              {/* 顶部总结操作栏 */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="btn-ai-summarize"
                  disabled={summaryPending}
                  onClick={() => void handleSummarize(false)}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {summaryPending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>正在生成总结...</span>
                    </>
                  ) : (
                    <>
                      <Bot className="w-3.5 h-3.5" />
                      <span>生成 AI 时间轴总结</span>
                    </>
                  )}
                </button>
                {summaryData && (
                  <button
                    type="button"
                    disabled={summaryPending}
                    onClick={() => void handleSummarize(true)}
                    title="强制重新生成总结（忽略本地缓存）"
                    className="w-8 h-8 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] flex items-center justify-center disabled:opacity-50 shrink-0 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${summaryPending ? "animate-spin" : ""}`} />
                  </button>
                )}
              </div>

              {summaryError && (
                <div className="p-2.5 rounded-lg border border-red-500/40 bg-[var(--bg-elevated)] text-red-500 text-[11px] leading-relaxed">
                  {summaryError}
                </div>
              )}

              {summaryData && (
                <div className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] space-y-2">
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span className="truncate">模型：{summaryData.model}</span>
                    {summaryData.fromCache && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-secondary)] shrink-0">
                        已缓存
                      </span>
                    )}
                  </div>
                  <div className="max-h-56 overflow-y-auto pr-1 text-[11.5px] text-[var(--text-primary)] space-y-1">
                    {renderRichTextWithAnchors(summaryData.summaryMarkdown)}
                  </div>
                </div>
              )}

              {/* 快捷提问胶囊 */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={askPending}
                    onClick={() => void handleAsk(q)}
                    className="px-2 py-1 rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[11px] text-[var(--text-secondary)] disabled:opacity-50 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {/* 多轮对话记录 */}
              {chatHistory.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span>伴读对话（最多携带最近 6 轮上下文）</span>
                    <button
                      type="button"
                      onClick={() => {
                        setChatHistory([]);
                        setAskError(null);
                      }}
                      className="flex items-center gap-0.5 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>清空会话</span>
                    </button>
                  </div>
                  <div
                    ref={chatScrollRef}
                    className="max-h-52 overflow-y-auto space-y-2 pr-1"
                  >
                    {chatHistory.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`p-2 rounded-lg text-[11.5px] ${
                          msg.role === "user"
                            ? "bg-[var(--accent-soft)] text-[var(--text-primary)] ml-5"
                            : "bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)] mr-2"
                        }`}
                      >
                        <div className="text-[10px] font-semibold text-[var(--text-muted)] mb-0.5">
                          {msg.role === "user" ? "我" : "AI 伴读"}
                        </div>
                        {msg.role === "assistant"
                          ? renderRichTextWithAnchors(msg.content)
                          : <div className="leading-relaxed break-words">{msg.content}</div>}
                      </div>
                    ))}
                    {askPending && (
                      <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 mr-2">
                        <Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
                        <span>正在结合字幕思考...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {askError && (
                <div className="p-2 rounded-lg border border-red-500/40 bg-[var(--bg-elevated)] text-red-500 text-[11px] leading-relaxed">
                  {askError}
                </div>
              )}

              {/* 追问输入框 */}
              <div className="space-y-1">
                <div className="flex items-end gap-1.5">
                  <textarea
                    rows={2}
                    data-testid="ai-companion-input"
                    value={questionInput}
                    maxLength={MAX_QUESTION_LEN}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleAsk();
                      }
                    }}
                    placeholder={
                      isNoSubtitleFallback
                        ? "无软字幕，将基于简介/章节/弹幕回答（Enter 发送）..."
                        : "基于本视频字幕追问（Enter 发送）..."
                    }
                    className="flex-1 resize-none px-2.5 py-1.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    data-testid="btn-ai-ask-send"
                    disabled={askPending || !questionInput.trim()}
                    onClick={() => void handleAsk()}
                    title="发送追问"
                    className="w-8 h-8 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] flex items-center justify-center shrink-0 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {askPending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] text-right tabular-nums">
                  {questionInput.length}/{MAX_QUESTION_LEN}
                </div>
              </div>
            </>
          )}
        </div>
      )}
      {open && activeTab === "notes" && (
        <div
          data-testid="video-notes-panel"
          className="border-t border-[var(--border-color)] p-2.5 space-y-2.5 text-xs bg-[var(--bg-surface)]"
        >
          {/* 顶部快捷输入区 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="flex items-center gap-1.5">
                <span className="font-mono px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-semibold tabular-nums">
                  [{formatTxtTimestamp(currentTime)}]
                </span>
                <span>快捷键 B 快速打点</span>
              </span>
              <span className="tabular-nums">
                {noteInput.length}/{MAX_VIDEO_NOTE_CONTENT_LEN}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={noteInputRef}
                type="text"
                data-testid="video-note-input"
                maxLength={MAX_VIDEO_NOTE_CONTENT_LEN}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSaveQuickNote();
                  }
                }}
                placeholder="输入笔记按 Enter，或留空直接打书签..."
                className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                data-testid="btn-save-video-note"
                onClick={handleSaveQuickNote}
                className="h-8 px-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
              >
                {noteInput.trim() ? "记笔记" : "打书签"}
              </button>
            </div>
          </div>

          {/* 导出操作栏 */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                data-testid="btn-copy-notes-md"
                disabled={currentVideoNotes.length === 0 && !(includeAiInExport && summaryData?.summaryMarkdown)}
                onClick={() => void handleCopyNotesMarkdown()}
                className="flex-1 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1 transition-colors"
              >
                {copiedNotesMd ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>复制 Markdown</span>
                  </>
                )}
              </button>
              <button
                type="button"
                data-testid="btn-export-notes-md"
                disabled={currentVideoNotes.length === 0 && !(includeAiInExport && summaryData?.summaryMarkdown)}
                onClick={handleExportNotesMarkdown}
                className="flex-1 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1 transition-colors"
              >
                <Download className="w-3 h-3" />
                <span>导出 .md</span>
              </button>
            </div>
            {summaryData?.summaryMarkdown && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none px-0.5">
                <input
                  type="checkbox"
                  checked={includeAiInExport}
                  onChange={(e) => setIncludeAiInExport(e.target.checked)}
                  className="accent-[var(--accent)] cursor-pointer"
                />
                <span>附带 AI 伴读总结</span>
              </label>
            )}
          </div>

          {/* 笔记列表区 */}
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 bg-[var(--bg-surface)]">
            {currentVideoNotes.length === 0 ? (
              <div className="py-6 px-2 text-center text-xs text-[var(--text-muted)] leading-relaxed">
                当前分 P 暂无笔记或时间书签
                <div className="mt-1 text-[11px]">播放中按 B 或上方输入即可快速记录</div>
              </div>
            ) : (
              currentVideoNotes.map((note) => {
                const isEditing = editingNoteId === note.id;
                return (
                  <div
                    key={note.id}
                    data-testid={`video-note-item-${note.id}`}
                    className="group p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:border-[rgba(var(--accent-rgb),0.45)] transition-colors space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSeekToTime?.(note.timeSec)}
                        title={`空降至 ${formatTxtTimestamp(note.timeSec)}`}
                        className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[10px] font-semibold tabular-nums hover:underline shrink-0"
                      >
                        {formatTxtTimestamp(note.timeSec)}
                      </button>

                      {!isEditing && (
                        <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(note.id);
                              setEditingNoteDraft(note.content);
                            }}
                            title="编辑笔记"
                            className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              deleteVideoNote(note.id);
                              showToast("已删除该条笔记", "success");
                            }}
                            title="删除笔记"
                            className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-red-500"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="space-y-1.5">
                        <input
                          autoFocus
                          type="text"
                          maxLength={MAX_VIDEO_NOTE_CONTENT_LEN}
                          value={editingNoteDraft}
                          onChange={(e) => setEditingNoteDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCommitEditNote(note.id);
                            } else if (e.key === "Escape") {
                              setEditingNoteId(null);
                              setEditingNoteDraft("");
                            }
                          }}
                          placeholder="留空则保存为纯时间书签"
                          className="w-full h-7 px-2 rounded bg-[var(--bg-input)] border border-[var(--accent)] text-xs text-[var(--text-primary)] focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(null);
                              setEditingNoteDraft("");
                            }}
                            className="px-2 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCommitEditNote(note.id)}
                            className="px-2 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11.5px] leading-relaxed break-words text-[var(--text-primary)]">
                        {note.content || (
                          <span className="text-[var(--text-muted)] italic">时间书签（点击铅笔补充备注）</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {allVideoNotesCount > 0 && (
            <div className="pt-1.5 border-t border-[var(--divider-color)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="tabular-nums">本视频共 {allVideoNotesCount} 条</span>
              {confirmClearNotes ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setConfirmClearNotes(false)}
                    className="px-2 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const removed = clearVideoNotesForVideo(video.bvid);
                      setConfirmClearNotes(false);
                      showToast(`已清空本视频 ${removed} 条笔记`, "success");
                    }}
                    className="px-2 py-0.5 rounded bg-red-500 text-white font-medium"
                  >
                    确认清空
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearNotes(true)}
                  className="hover:text-red-500 transition-colors"
                >
                  清空本视频笔记
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
