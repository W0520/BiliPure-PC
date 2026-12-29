use serde_json::Value;
use url::Url;

/// 禁止访问的遥测、埋点、广告域名清单
const BLOCKED_HOSTS: &[&str] = &[
    "data.bilibili.com",
    "cm.bilibili.com",
    "log.bilibili.com",
    "dataflow.biliapi.com",
    "api.bilibili.co",
];

const BLOCKED_PATH_PREFIXES: &[&str] = &[
    "/x/report/",
    "/x/click-interface/web/heartbeat",
    "/log/web",
    "/data/upload",
];

/// 判断外发 URL 是否属于遥测/埋点/广告域名或路径（默认严禁上报）
pub fn is_blocked_telemetry_url(raw_url: &str) -> bool {
    is_blocked_telemetry_url_with_policy(raw_url, false)
}

/// 当用户显式开启“云端同步播放历史”时，放行 `/x/v2/history/report` 与 `/x/click-interface/web/heartbeat`（仅限 api.bilibili.com）
pub fn is_blocked_telemetry_url_with_policy(raw_url: &str, allow_history_report: bool) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    let mut is_api_bilibili = false;
    if let Some(host) = parsed.host_str() {
        let lower = host.to_ascii_lowercase();
        is_api_bilibili = lower == "api.bilibili.com";
        if BLOCKED_HOSTS
            .iter()
            .any(|&b| lower == b || lower.ends_with(&format!(".{b}")))
        {
            return true;
        }
        if lower.starts_with("report.")
            || lower.contains("cm.bilibili")
            || lower.contains("data.bilibili")
        {
            return true;
        }
    }
    let path = parsed.path().to_ascii_lowercase();
    if allow_history_report
        && is_api_bilibili
        && (path == "/x/v2/history/report" || path == "/x/click-interface/web/heartbeat")
    {
        return false;
    }
    if !allow_history_report && path == "/x/v2/history/report" {
        return true;
    }
    BLOCKED_PATH_PREFIXES
        .iter()
        .any(|prefix| path.starts_with(prefix))
}

fn value_is_truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
        Value::String(s) => !s.is_empty() && s != "0" && s != "false",
        Value::Object(map) => !map.is_empty(),
        Value::Array(arr) => !arr.is_empty(),
        Value::Null => false,
    }
}

fn contains_ad_keyword(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    ["广告", "推广", "商业", "创作推广", "软广", "赞助", "会员购", "游戏中心"]
        .iter()
        .any(|kw| lower.contains(kw))
}

fn is_commercial_url(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    [
        "mall.bilibili.com",
        "cm.bilibili.com",
        "taobao.com",
        "tmall.com",
        "jd.com",
        "pinduoduo.com",
        "yangkeduo.com",
        "b23.tv/mall",
        "game.bilibili.com",
    ]
    .iter()
    .any(|dom| lower.contains(dom))
}

/// 判断推荐/分区流单条卡片是否为广告、商业推广、直播引流或非正常视频
pub fn is_feed_item_ad(item: &Value) -> bool {
    let Some(obj) = item.as_object() else {
        return true;
    };

    if obj.get("is_ad").is_some_and(value_is_truthy) {
        return true;
    }
    if obj.get("ad_info").is_some_and(value_is_truthy) {
        return true;
    }
    if obj.get("business_info").is_some_and(value_is_truthy) {
        return true;
    }
    if obj.get("cm_mark").is_some_and(value_is_truthy) {
        return true;
    }

    if let Some(goto) = obj.get("goto").and_then(|v| v.as_str()) {
        if !goto.is_empty() && goto != "av" {
            return true;
        }
    }

    if let Some(uri) = obj.get("uri").and_then(|v| v.as_str()) {
        let lower_uri = uri.to_ascii_lowercase();
        if lower_uri.contains("live.bilibili.com") || is_commercial_url(&lower_uri) {
            return true;
        }
    }

    if let Some(reason) = obj.get("rcmd_reason") {
        if let Some(content) = reason.get("content").and_then(|v| v.as_str()) {
            if contains_ad_keyword(content) {
                return true;
            }
        }
        if let Some(text) = reason.as_str() {
            if contains_ad_keyword(text) {
                return true;
            }
        }
    }

    if let Some(title) = obj.get("title").and_then(|v| v.as_str()) {
        if title.trim().is_empty() {
            return true;
        }
    }

    let has_bvid = obj
        .get("bvid")
        .and_then(|v| v.as_str())
        .is_some_and(|s| s.starts_with("BV"));
    let has_aid = obj
        .get("id")
        .or_else(|| obj.get("aid"))
        .and_then(|v| v.as_i64())
        .is_some_and(|id| id > 0);

    !(has_bvid || has_aid)
}

pub fn filter_feed_items(items: Vec<Value>) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items.into_iter().filter(|item| !is_feed_item_ad(item)).collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

/// 过滤番剧/影视 PGC 索引列表中的广告与商业推广条目
pub fn filter_pgc_items(items: Vec<Value>) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let Some(obj) = item.as_object() else {
                return false;
            };
            if obj.get("is_ad").is_some_and(value_is_truthy)
                || obj.get("ad_info").is_some_and(value_is_truthy)
                || obj.get("business_info").is_some_and(value_is_truthy)
                || obj.get("cm_mark").is_some_and(value_is_truthy)
            {
                return false;
            }
            if let Some(url) = obj.get("link").or_else(|| obj.get("url")).and_then(|v| v.as_str()) {
                if is_commercial_url(url) || url.to_ascii_lowercase().contains("live.bilibili.com") {
                    return false;
                }
            }
            let has_season_id = obj
                .get("season_id")
                .and_then(|v| v.as_i64())
                .is_some_and(|id| id > 0);
            let has_title = obj
                .get("title")
                .and_then(|v| v.as_str())
                .is_some_and(|t| !t.trim().is_empty());
            has_season_id && has_title
        })
        .collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

/// 过滤搜索热词中的商业推广项
pub fn filter_hot_search(items: Vec<Value>) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let Some(obj) = item.as_object() else {
                return false;
            };
            if obj.get("is_commercial").is_some_and(value_is_truthy) {
                return false;
            }
            if obj.get("is_ad").is_some_and(value_is_truthy) {
                return false;
            }
            if let Some(icon) = obj.get("icon").and_then(|v| v.as_str()) {
                if icon.contains("commercial") || icon.contains("ad") {
                    return false;
                }
            }
            if let Some(show_name) = obj.get("show_name").and_then(|v| v.as_str()) {
                if contains_ad_keyword(show_name) {
                    return false;
                }
            }
            true
        })
        .collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

/// 过滤视频相关推荐中的推广与非正常视频卡片
pub fn filter_related_videos(items: Vec<Value>) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let Some(obj) = item.as_object() else {
                return false;
            };
            if obj.get("is_ad").is_some_and(value_is_truthy)
                || obj.get("ad_info").is_some_and(value_is_truthy)
                || obj.get("cm_mark").is_some_and(value_is_truthy)
            {
                return false;
            }
            obj.get("bvid")
                .and_then(|v| v.as_str())
                .is_some_and(|s| s.starts_with("BV"))
        })
        .collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

/// 过滤动态流中的带货推广动态与商品附加卡（`ADDITIONAL_TYPE_GOODS`、`goods` 等）
pub fn filter_dynamic_items(items: Vec<Value>) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let Some(obj) = item.as_object() else {
                return false;
            };
            let dyn_mod = item.pointer("/modules/module_dynamic");
            if let Some(additional) = dyn_mod.and_then(|m| m.get("additional")) {
                if let Some(add_type) = additional.get("type").and_then(|t| t.as_str()) {
                    if add_type == "ADDITIONAL_TYPE_GOODS" || add_type == "ADDITIONAL_TYPE_AD" {
                        return false;
                    }
                }
                if additional.get("goods").is_some_and(value_is_truthy) {
                    return false;
                }
            }
            // 检查附加卡片文本或商品跳转链接
            if let Some(desc_nodes) = dyn_mod
                .and_then(|m| m.pointer("/desc/rich_text_nodes"))
                .and_then(|v| v.as_array())
            {
                let has_goods_node = desc_nodes.iter().any(|node| {
                    node.get("type")
                        .and_then(|t| t.as_str())
                        .is_some_and(|t| t == "RICH_TEXT_NODE_TYPE_GOODS" || t == "RICH_TEXT_NODE_TYPE_TAOBAO")
                        || node
                            .get("jump_url")
                            .and_then(|u| u.as_str())
                            .is_some_and(is_commercial_url)
                });
                if has_goods_node {
                    return false;
                }
            }
            // 过滤转发原动态带货
            if let Some(orig) = obj.get("orig") {
                let orig_add_type = orig
                    .pointer("/modules/module_dynamic/additional/type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if orig_add_type == "ADDITIONAL_TYPE_GOODS" {
                    return false;
                }
            }
            true
        })
        .collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

/// 过滤评论区置顶商业推广与带蓝链电商/会员购商品卡的评论，同时保留 UP 主正常勘误/资料补充置顶
pub fn filter_comment_replies(items: Vec<Value>, is_top: bool) -> (Vec<Value>, usize) {
    let total = items.len();
    let kept: Vec<Value> = items
        .into_iter()
        .filter(|item| {
            let Some(obj) = item.as_object() else {
                return false;
            };
            if let Some(card_label) = obj.get("card_label").and_then(|v| v.as_array()) {
                if card_label.iter().any(|label| {
                    label
                        .get("text_content")
                        .and_then(|t| t.as_str())
                        .is_some_and(contains_ad_keyword)
                }) {
                    return false;
                }
            }

            // 检查评论内容中的 jump_url（精确针对电商/带货商品链接，绝不误伤 GitHub/B站时间戳/文档链接）
            let has_commercial_jump = obj
                .get("content")
                .and_then(|c| c.get("jump_url"))
                .and_then(|j| j.as_object())
                .is_some_and(|map| {
                    map.iter().any(|(k, v)| {
                        let lk = k.to_ascii_lowercase();
                        let title = v.get("title").and_then(|t| t.as_str()).unwrap_or("");
                        let extra_word = v
                            .get("extra")
                            .and_then(|e| e.get("is_word_search"))
                            .is_some_and(value_is_truthy);
                        let goods_item = v
                            .get("extra")
                            .and_then(|e| e.get("goods_item_id"))
                            .is_some_and(value_is_truthy);
                        is_commercial_url(&lk)
                            || goods_item
                            || (!extra_word
                                && (title.contains("领券")
                                    || title.contains("同款")
                                    || title.contains("下单")
                                    || title.contains("优惠券")
                                    || title.contains("立即购买")))
                            || (is_top
                                && v.get("pc_url").is_some()
                                && !extra_word
                                && contains_ad_keyword(title))
                    })
                });

            if has_commercial_jump {
                return false;
            }

            if is_top {
                let msg = obj
                    .get("content")
                    .and_then(|c| c.get("message"))
                    .and_then(|m| m.as_str())
                    .unwrap_or("");
                if [
                    "领券",
                    "下单",
                    "优惠券",
                    "买同款",
                    "店铺链接",
                    "商品链接",
                    "拼多多",
                    "百亿补贴",
                ]
                .iter()
                .any(|kw| msg.contains(kw))
                {
                    return false;
                }
            }

            true
        })
        .collect();
    let removed = total.saturating_sub(kept.len());
    (kept, removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_telemetry_domain_blocking() {
        assert!(is_blocked_telemetry_url("https://data.bilibili.com/log/web"));
        assert!(is_blocked_telemetry_url("https://cm.bilibili.com/cm/api/fees/pc"));
        assert!(is_blocked_telemetry_url("https://api.bilibili.com/x/report/click/web/h5"));
        assert!(is_blocked_telemetry_url("https://api.bilibili.com/x/click-interface/web/heartbeat"));
        assert!(is_blocked_telemetry_url("https://api.bilibili.com/x/v2/history/report"));
        assert!(!is_blocked_telemetry_url_with_policy("https://api.bilibili.com/x/v2/history/report", true));
        assert!(!is_blocked_telemetry_url_with_policy("https://api.bilibili.com/x/click-interface/web/heartbeat", true));
        assert!(is_blocked_telemetry_url_with_policy("https://data.bilibili.com/x/click-interface/web/heartbeat", true));
        assert!(is_blocked_telemetry_url_with_policy("https://cm.bilibili.com/cm/api/fees/pc", true));
        assert!(!is_blocked_telemetry_url("https://api.bilibili.com/x/web-interface/nav"));
        assert!(!is_blocked_telemetry_url("https://api.bilibili.com/x/player/wbi/playurl"));
    }

    #[test]
    fn test_pgc_items_filtering() {
        let raw = vec![
            json!({ "season_id": 28747, "title": "凡人修仙传", "badge": "出品" }),
            json!({ "season_id": 99999, "title": "商业推广番剧", "is_ad": true }),
            json!({ "season_id": 88888, "title": "商城引流", "link": "https://mall.bilibili.com/detail" }),
            json!({ "season_id": 0, "title": "无ID无效条目" }),
        ];
        let (kept, removed) = filter_pgc_items(raw);
        assert_eq!(removed, 3);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0]["season_id"], 28747);
    }

    #[test]
    fn test_feed_ad_filtering_coverage() {
        let raw = vec![
            json!({ "bvid": "BV1xx411c7mD", "goto": "av", "title": "正常科普视频" }),
            json!({ "bvid": "BV1ad0000001", "goto": "av", "is_ad": true, "title": "广告标记视频" }),
            json!({ "bvid": "BV1ad0000002", "goto": "av", "ad_info": { "creative_id": 123 }, "title": "ad_info视频" }),
            json!({ "bvid": "BV1ad0000003", "goto": "av", "cm_mark": 1, "title": "cm_mark推广" }),
            json!({ "id": 999, "goto": "live", "uri": "https://live.bilibili.com/999", "title": "直播引流" }),
            json!({ "bvid": "BV1ad0000004", "goto": "av", "rcmd_reason": { "content": "创作推广" }, "title": "软广" }),
            json!({ "bvid": "BV1ok0000005", "goto": "av", "is_ad": false, "cm_mark": 0, "title": "纯净视频2" }),
        ];

        let (kept, removed) = filter_feed_items(raw);
        assert_eq!(removed, 5);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0]["bvid"], "BV1xx411c7mD");
        assert_eq!(kept[1]["bvid"], "BV1ok0000005");
    }

    #[test]
    fn test_hot_search_dynamic_and_comment_filtering() {
        let hot = vec![
            json!({ "keyword": "Rust 2024", "show_name": "Rust 2024", "is_commercial": 0 }),
            json!({ "keyword": "某电商大促", "show_name": "某电商大促", "is_commercial": 1 }),
        ];
        let (kept_hot, removed_hot) = filter_hot_search(hot);
        assert_eq!(removed_hot, 1);
        assert_eq!(kept_hot.len(), 1);

        // 动态带货卡片应被剔除，正常视频动态保留
        let dynamics = vec![
            json!({
                "id_str": "1",
                "modules": {
                    "module_dynamic": {
                        "additional": { "type": "ADDITIONAL_TYPE_GOODS", "goods": { "items": [1] } }
                    }
                }
            }),
            json!({
                "id_str": "2",
                "modules": { "module_dynamic": { "major": { "type": "MAJOR_TYPE_ARCHIVE" } } }
            }),
        ];
        let (kept_dyn, rm_dyn) = filter_dynamic_items(dynamics);
        assert_eq!(rm_dyn, 1);
        assert_eq!(kept_dyn.len(), 1);
        assert_eq!(kept_dyn[0]["id_str"], "2");

        // 置顶商单应剔除，但 UP 主正常勘误/资料补充置顶必须保留
        let top_comments = vec![
            json!({
                "rpid": 1,
                "content": {
                    "message": "点这里领券下单同款外设",
                    "jump_url": {
                        "https://mall.bilibili.com/detail.html": { "title": "同款优惠下单" }
                    }
                }
            }),
            json!({
                "rpid": 2,
                "content": {
                    "message": "【勘误与源码仓库】03:45 处代码已更新至 GitHub，欢迎查阅补充资料。",
                    "jump_url": {
                        "https://github.com/example/repo": { "title": "源码仓库" }
                    }
                }
            }),
        ];
        let (kept_c, removed_c) = filter_comment_replies(top_comments, true);
        assert_eq!(removed_c, 1);
        assert_eq!(kept_c.len(), 1);
        assert_eq!(kept_c[0]["rpid"], 2);
    }

    #[test]
    fn test_region_feed_formats_kept_and_ads_removed() {
        // 覆盖 ranking/v2、newlist、ranking/region 三种无 goto 字段的真实返回结构，以及混入广告
        let raw = vec![
            json!({
                "bvid": "BV13LkUz1ExJ",
                "aid": 117742820728418i64,
                "cid": 44241388277i64,
                "title": "newlist 正常分区视频",
                "duration": 16,
                "owner": { "mid": 391100, "name": "轩" },
                "stat": { "view": 90, "danmaku": 0 }
            }),
            json!({
                "bvid": "BV1RoZnYqE5K",
                "aid": "114257756685549",
                "title": "ranking/region 正常分区视频",
                "duration": "8:58",
                "play": 5785877,
                "video_review": 15008,
                "mid": 1745143606,
                "author": "争取最后的自由"
            }),
            json!({
                "bvid": "BV1adRegion01",
                "aid": 9999,
                "title": "分区混入广告",
                "is_ad": true
            }),
            json!({
                "id": 8888,
                "goto": "live",
                "uri": "https://live.bilibili.com/8888",
                "title": "分区混入直播"
            }),
        ];

        let (kept, removed) = filter_feed_items(raw);
        assert_eq!(removed, 2);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0]["bvid"], "BV13LkUz1ExJ");
        assert_eq!(kept[1]["bvid"], "BV1RoZnYqE5K");
    }
}
