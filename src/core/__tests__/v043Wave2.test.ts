import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCAL_DATA } from "../../services/api";
import { useLocalStore } from "../../store/localStore";
import { buildCommandPaletteGroups } from "../../utils/commandPalette";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  normalizePlayerKeyBindings,
} from "../../utils/playerShortcuts";
import {
  MAX_VIDEO_NOTES,
  MAX_VIDEO_NOTE_CONTENT_LEN,
  filterVideoNotesByKeyword,
  findNearestVideoNote,
  formatAllVideoNotesMarkdown,
  formatVideoNotesMarkdown,
  getVideoNotesForVideo,
  normalizeVideoNotesList,
} from "../../utils/videoNotes";

function resetLocalStore() {
  useLocalStore.setState({
    data: structuredClone(DEFAULT_LOCAL_DATA),
    loaded: true,
  });
}

describe("v0.4.3 Wave2 视频时间轴笔记与书签 store", () => {
  beforeEach(resetLocalStore);

  it("支持新增、更新、删除与按视频清空，并自动截断 1000 字符", () => {
    const store = useLocalStore.getState();
    const longContent = `  ${"笔".repeat(MAX_VIDEO_NOTE_CONTENT_LEN + 120)}  `;
    const created = store.addVideoNote({
      bvid: "BV1Q5411W7Zk",
      cid: 1001,
      page: 2,
      videoTitle: "Rust 异步原理",
      pic: "https://i0.hdslb.com/a.jpg",
      ownerName: "示例UP主",
      timeSec: 75.38,
      content: longContent,
    });

    expect(created.timeSec).toBe(75.4);
    expect(created.page).toBe(2);
    expect(created.content.length).toBe(MAX_VIDEO_NOTE_CONTENT_LEN);

    const bookmarkOnly = store.addVideoNote({
      bvid: "BV1other00001",
      cid: 2002,
      videoTitle: "另一个视频",
      timeSec: -10,
      content: "   ",
    });
    expect(bookmarkOnly.timeSec).toBe(0);
    expect(bookmarkOnly.content).toBe("");

    expect(store.updateVideoNote(created.id, "核心观点：Future 是惰性的")).toBe(true);
    expect(store.updateVideoNote("not-exist", "x")).toBe(false);
    const updated = useLocalStore.getState().data.videoNotes.find((n) => n.id === created.id);
    expect(updated?.content).toBe("核心观点：Future 是惰性的");

    expect(store.clearVideoNotesForVideo("BV1Q5411W7Zk")).toBe(1);
    expect(useLocalStore.getState().data.videoNotes.length).toBe(1);
    expect(store.deleteVideoNote(bookmarkOnly.id)).toBe(true);
    expect(useLocalStore.getState().data.videoNotes.length).toBe(0);
  });

  it("超过 1000 条时按 updatedAt 降序保留最新 1000 条", () => {
    const rawList = Array.from({ length: MAX_VIDEO_NOTES + 50 }, (_, i) => ({
      id: `n-${i}`,
      bvid: "BV1cap0000001",
      cid: 1,
      page: 1,
      videoTitle: "上限测试",
      pic: "",
      ownerName: "UP",
      timeSec: i,
      content: `内容-${i}`,
      createdAt: 1700000000 + i,
      updatedAt: 1700000000 + i,
    }));

    const normalized = normalizeVideoNotesList(rawList);
    expect(normalized.length).toBe(MAX_VIDEO_NOTES);
    expect(normalized[0].id).toBe(`n-${MAX_VIDEO_NOTES + 49}`);
    expect(normalized[normalized.length - 1].id).toBe("n-50");
  });

  it("旧版 local_data.json 缺省 videoNotes 时可兼容读取", () => {
    expect(DEFAULT_LOCAL_DATA.videoNotes).toEqual([]);
    expect(normalizeVideoNotesList(undefined)).toEqual([]);
    expect(normalizeVideoNotesList(null)).toEqual([]);
  });
});

describe("v0.4.3 Wave2 Markdown 导出与笔记检索纯函数", () => {
  const sampleNotes = [
    {
      id: "a",
      bvid: "BV1aa11bb22cc",
      cid: 11,
      page: 1,
      videoTitle: "Tauri 2 实战教程",
      pic: "",
      ownerName: "极客示例",
      timeSec: 125,
      content: "这里讲 IPC 安全边界",
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: "b",
      bvid: "BV1aa11bb22cc",
      cid: 11,
      page: 1,
      videoTitle: "Tauri 2 实战教程",
      pic: "",
      ownerName: "极客示例",
      timeSec: 42,
      content: "",
      createdAt: 101,
      updatedAt: 101,
    },
    {
      id: "c",
      bvid: "BV1aa11bb22cc",
      cid: 22,
      page: 2,
      videoTitle: "Tauri 2 实战教程",
      pic: "",
      ownerName: "极客示例",
      timeSec: 15,
      content: "P2 打包技巧",
      createdAt: 102,
      updatedAt: 102,
    },
  ];

  it("formatVideoNotesMarkdown 正确生成含与不含 AI 总结的结构化 Markdown", () => {
    const p1Notes = getVideoNotesForVideo(sampleNotes, "BV1aa11bb22cc", 11);
    expect(p1Notes.map((n) => n.id)).toEqual(["b", "a"]);

    const withoutAi = formatVideoNotesMarkdown(
      { bvid: "BV1aa11bb22cc", title: "Tauri 2 实战教程", ownerName: "极客示例" },
      p1Notes
    );
    expect(withoutAi).toContain("# Tauri 2 实战教程");
    expect(withoutAi).toContain("https://www.bilibili.com/video/BV1aa11bb22cc");
    expect(withoutAi).toContain("- **[00:42]** 时间书签");
    expect(withoutAi).toContain("- **[02:05]** 这里讲 IPC 安全边界");
    expect(withoutAi).not.toContain("## AI 伴读总结");

    const withAi = formatVideoNotesMarkdown(
      { bvid: "BV1aa11bb22cc", title: "Tauri 2 实战教程", ownerName: "极客示例" },
      p1Notes,
      "- **[01:00]** 总结重点"
    );
    expect(withAi).toContain("## AI 伴读总结");
    expect(withAi).toContain("- **[01:00]** 总结重点");

    const allMd = formatAllVideoNotesMarkdown(sampleNotes);
    expect(allMd).toContain("共 1 个视频 · 3 条笔记/书签");
    expect(allMd).toContain("P2 · P2 打包技巧");
  });

  it("filterVideoNotesByKeyword 与 findNearestVideoNote 工作准确", () => {
    expect(filterVideoNotesByKeyword(sampleNotes, "ipc").map((n) => n.id)).toEqual(["a"]);
    expect(filterVideoNotesByKeyword(sampleNotes, "极客 打包").map((n) => n.id)).toEqual(["c"]);
    expect(filterVideoNotesByKeyword(sampleNotes, "不存在").length).toBe(0);

    const nearest = findNearestVideoNote(sampleNotes, 127, 600);
    expect(nearest?.id).toBe("a");
    expect(findNearestVideoNote(sampleNotes, 300, 600)).toBeNull();
  });
});

describe("v0.4.3 Wave2 快捷键 addBookmark 与 Ctrl+K 笔记检索", () => {
  it("addBookmark 默认绑定 B 且旧配置自动补全", () => {
    expect(DEFAULT_PLAYER_KEY_BINDINGS.addBookmark).toBe("B");
    const migrated = normalizePlayerKeyBindings({ togglePlay: "K" });
    expect(migrated.togglePlay).toBe("K");
    expect(migrated.addBookmark).toBe("B");
    const disabled = normalizePlayerKeyBindings({ addBookmark: "" });
    expect(disabled.addBookmark).toBe("");
  });

  it("Ctrl+K 命令面板模糊检索笔记书签并返回带 initialTime 的直达路由", () => {
    const groups = buildCommandPaletteGroups({
      query: "安全边界",
      customShortcuts: [],
      localHistory: [],
      localFolders: [],
      videoNotes: [
        {
          id: "note-42",
          bvid: "BV1noteTest99",
          cid: 888,
          page: 2,
          videoTitle: "桌面端安全实践",
          pic: "",
          ownerName: "测试UP主",
          timeSec: 185.5,
          content: "重点解释了 IPC 安全边界校验",
          createdAt: 1700000000,
          updatedAt: 1700000000,
        },
      ],
    });

    const noteGroup = groups.find((g) => g.id === "notes");
    expect(noteGroup).toBeDefined();
    expect(noteGroup?.label).toBe("笔记书签");
    const item = noteGroup?.items[0];
    expect(item?.title).toContain("[03:05]");
    expect(item?.title).toContain("IPC 安全边界校验");
    expect(item?.route).toEqual({
      page: "video",
      bvid: "BV1noteTest99",
      cid: 888,
      pageNumber: 2,
      initialTime: 185.5,
      title: "桌面端安全实践",
    });
  });
});
