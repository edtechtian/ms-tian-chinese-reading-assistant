const state = {
  text: "",
  textFontSize: 26,
  japaneseEnabled: false,
  pinyin: null,
  selectedSpan: null,
  translationContext: null,
  translationCache: new Map(),
  translationPending: new Map(),
  alignmentContext: null,
  alignmentPromise: null,
  alignmentMaps: null,
  selectionTimer: 0,
  hoverTimer: 0,
  hoverRequestId: 0,
  pinyinMode: null,
  hoverPinyinAnchor: null,
  hoverPinyinWord: "",
  dragSelection: null,
  pendingSelectionData: null,
  suppressNextClick: false,
};

const $ = (id) => document.getElementById(id);
const emptyState = $("empty-state");
const reader = $("reader");
const pages = $("pages");
const readerStage = $("reader-stage");
const quickTextInput = $("quick-text-input");
const quickTextStart = $("quick-text-start");
const textDialog = $("text-dialog");
const dialogTextInput = $("dialog-text-input");
const dialogTextStart = $("dialog-text-start");
const popover = $("pinyin-popover");
const translationPopover = $("translation-popover");
const translationSource = $("translation-source");
const translationSourcePinyin = $("translation-source-pinyin");
const translationNote = $("translation-note");
const translationWarning = $("translation-warning");
const japaneseToggle = $("japanese-toggle");
const MAX_TRANSLATION_CHARS = 120;
const SELECTION_TRANSLATION_DELAY = 520;
const HOVER_HIGHLIGHT_DELAY = 55;

function languageText(chinese, english, japanese = "") {
  const parts = [chinese, english];
  if (state.japaneseEnabled && japanese) parts.push(japanese);
  return parts.filter(Boolean).join(" / ");
}

if (window.lucide) window.lucide.createIcons();

function isHan(char) {
  return /\p{Script=Han}/u.test(char);
}

function countCharacters(value) {
  return Array.from(value).filter((char) => !/\s/u.test(char)).length;
}

function countHanCharacters(value) {
  return Array.from(value).filter(isHan).length;
}

function setFileState(label, type = "idle") {
  const element = $("file-state");
  element.textContent = label;
  element.dataset.state = type;
}

function updateTextInputState(input, countElement, button) {
  const count = countCharacters(input.value);
  countElement.textContent = languageText(`${count} 字`, `${count} characters`, `${count} 文字`);
  button.disabled = count === 0;
}

function updateDocumentCard() {
  const count = countCharacters(state.text);
  const card = $("document-card");
  card.classList.toggle("is-empty", !state.text);
  $("document-name").textContent = state.text ? languageText("文本已就绪", "Text ready", "テキスト準備完了") : languageText("等待粘贴中文", "Paste Chinese to begin", "中国語を貼り付けて開始");
  $("document-meta").textContent = state.text ? languageText(`${count} 字 · 可随时编辑`, `${count} characters · Editable`, `${count} 文字 · 編集できます`) : languageText("支持中文、英文和日语", "Chinese, English, and Japanese", "中国語・英語・日本語");
  setFileState(state.text ? languageText("阅读中", "Reading", "読書中") : languageText("未开始", "Not started", "未開始"), state.text ? "ready" : "idle");
  $("clear-document").hidden = !state.text;
}

async function loadPinyin() {
  if (state.pinyin) return state.pinyin;
  try {
    const module = await import("https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/+esm");
    state.pinyin = module.pinyin;
  } catch (error) {
    console.warn("拼音库加载失败，将使用内置常用字表", error);
    state.pinyin = (value) => FALLBACK_PINYIN[value] || value;
  }
  return state.pinyin;
}

const FALLBACK_PINYIN = {
  我: "wǒ", 你: "nǐ", 他: "tā", 她: "tā", 它: "tā", 是: "shì", 的: "de", 了: "le", 在: "zài", 有: "yǒu", 人: "rén", 一: "yī", 不: "bù", 这: "zhè", 那: "nà", 中: "zhōng", 国: "guó", 文: "wén", 字: "zì", 读: "dú", 书: "shū", 学: "xué", 生: "shēng", 老: "lǎo", 师: "shī", 好: "hǎo", 大: "dà", 小: "xiǎo", 天: "tiān", 地: "dì", 心: "xīn", 声: "shēng", 音: "yīn", 看: "kàn", 点: "diǎn", 说: "shuō", 明: "míng", 亮: "liàng", 语: "yǔ", 言: "yán", 拼: "pīn", 音: "yīn", 练: "liàn", 习: "xí", 开: "kāi", 关: "guān", 眼: "yǎn", 前: "qián", 后: "hòu", 也: "yě", 会: "huì", 来: "lái", 去: "qù", 和: "hé", 与: "yǔ", 很: "hěn", 多: "duō", 这: "zhè", 个: "gè", 什: "shén", 么: "me", 还: "hái", 可: "kě", 以: "yǐ", 就: "jiù", 把: "bǎ", 里: "lǐ", 面: "miàn"
};

function formatPinyin(char) {
  if (!isHan(char)) return char === " " ? "空格" : "非汉字";
  if (!state.pinyin) return FALLBACK_PINYIN[char] || "加载中";
  try {
    const result = state.pinyin(char, { toneType: "symbol", type: "array" });
    return Array.isArray(result) ? result[0] : result;
  } catch {
    return FALLBACK_PINYIN[char] || char;
  }
}

function formatWordPinyin(value) {
  const text = normalizeTranslationText(value);
  const hanCharacters = Array.from(text).filter(isHan);
  if (!hanCharacters.length) return "";
  if (!state.pinyin) return hanCharacters.map((char) => FALLBACK_PINYIN[char] || "…").join(" ");
  try {
    const result = state.pinyin(text, { toneType: "symbol", type: "array", nonZh: "removed" });
    const syllables = Array.isArray(result) ? result : String(result).split(/\s+/u);
    const filtered = syllables.map((syllable) => String(syllable).trim()).filter(Boolean);
    return (filtered.length ? filtered : hanCharacters.map((char) => FALLBACK_PINYIN[char] || char)).join(" ");
  } catch {
    return hanCharacters.map((char) => FALLBACK_PINYIN[char] || char).join(" ");
  }
}

const LOCAL_TRANSLATIONS = {
  "春天来了，花儿开了。": { en: "Spring came and the flowers bloomed.", ja: "春が来て、花が咲きました。" },
  "学生喜欢学习中文。": { en: "Students enjoy learning Chinese.", ja: "学生たちは中国語を学ぶのが好きです。" },
  "我每天阅读中文。": { en: "I read Chinese every day.", ja: "私は毎日中国語を読んでいます。" },
  "核心内容：探讨幽默感与笑的演化科学": { en: "Core Content: Exploring the Evolutionary Science of Humor and Laughter", ja: "コアコンテンツ：ユーモアと笑いの進化科学を探る" },
};

const LOCAL_WORD_TRANSLATIONS = {
  "zh-CN|en|我": "I", "zh-CN|ja|我": "私", "en|zh-CN|i": "我", "en|ja|i": "私", "ja|zh-CN|私": "我", "ja|en|私": "I",
  "zh-CN|en|细胞": "cells", "zh-CN|ja|细胞": "細胞", "en|zh-CN|cells": "细胞", "en|ja|cells": "細胞", "ja|zh-CN|細胞": "细胞", "ja|en|細胞": "cells",
  "zh-CN|en|春天": "Spring", "zh-CN|ja|春天": "春", "en|zh-CN|spring": "春天", "en|ja|spring": "春", "ja|zh-CN|春": "春天", "ja|en|春": "Spring",
  "zh-CN|en|来了": "came", "zh-CN|ja|来了": "来ました", "en|zh-CN|came": "来了", "ja|zh-CN|来ました": "来了",
  "zh-CN|en|花儿": "flowers", "zh-CN|ja|花儿": "花", "en|zh-CN|flowers": "花儿", "ja|zh-CN|花": "花儿",
  "zh-CN|en|学生": "students", "zh-CN|ja|学生": "学生", "en|zh-CN|students": "学生",
  "zh-CN|en|喜欢": "enjoy", "zh-CN|ja|喜欢": "好き", "en|zh-CN|enjoy": "喜欢", "en|ja|enjoy": "好き", "ja|zh-CN|好き": "喜欢", "ja|en|好き": "enjoy",
  "zh-CN|en|学习": "learning", "zh-CN|ja|学习": "学ぶ", "en|zh-CN|learning": "学习", "en|ja|learning": "学ぶ", "ja|zh-CN|学ぶ": "学习", "ja|en|学ぶ": "learning",
  "zh-CN|en|中文": "Chinese", "zh-CN|ja|中文": "中国語", "en|zh-CN|chinese": "中文", "en|ja|chinese": "中国語", "ja|zh-CN|中国語": "中文", "ja|en|中国語": "Chinese",
  "zh-CN|en|演化": "Evolution", "zh-CN|ja|演化": "進化", "en|zh-CN|evolution": "演化", "en|zh-CN|evolutionary": "演化", "en|ja|evolution": "進化", "en|ja|evolutionary": "進化", "ja|zh-CN|進化": "演化", "ja|en|進化": "Evolution",
  "zh-CN|en|核心": "Core", "zh-CN|ja|核心": "コア", "en|zh-CN|core": "核心", "en|ja|core": "コア", "ja|zh-CN|コア": "核心", "ja|en|コア": "Core",
  "zh-CN|en|内容": "Content", "zh-CN|ja|内容": "コンテンツ", "en|zh-CN|content": "内容", "en|ja|content": "コンテンツ", "ja|zh-CN|コンテンツ": "内容", "ja|en|コンテンツ": "Content",
  "zh-CN|en|探讨": "Exploring", "zh-CN|ja|探讨": "探る", "en|zh-CN|exploring": "探讨", "en|ja|exploring": "探る", "ja|zh-CN|探る": "探讨", "ja|en|探る": "Exploring",
  "zh-CN|en|幽默感": "Humor", "zh-CN|ja|幽默感": "ユーモア", "en|zh-CN|humor": "幽默感", "en|ja|humor": "ユーモア", "ja|zh-CN|ユーモア": "幽默感", "ja|en|ユーモア": "Humor",
  "zh-CN|en|笑": "Laughter", "zh-CN|ja|笑": "笑い", "en|zh-CN|laughter": "笑", "en|ja|laughter": "笑い", "ja|zh-CN|笑い": "笑", "ja|en|笑い": "Laughter",
  "zh-CN|en|科学": "Science", "zh-CN|ja|科学": "科学", "en|zh-CN|science": "科学", "en|ja|science": "科学", "ja|zh-CN|科学": "科学", "ja|en|科学": "Science",
};

const JAPANESE_READINGS = {
  "細胞": "さいぼう", "学生": "がくせい", "中国語": "ちゅうごくご", "学ぶ": "まなぶ", "好き": "すき", "毎日": "まいにち", "読む": "よむ", "読": "よ", "春": "はる", "来": "く", "花": "はな", "好きです": "すきです"
};

const TRANSLATION_ENDPOINT = "https://api.mymemory.translated.net/get";

function normalizeTranslationText(value) {
  return value.replace(/\s+/gu, " ").trim();
}

// PDF text extraction often inserts a newline at every visual line. Keep blank
// lines as paragraph boundaries, but join ordinary wrapped lines back together.
function normalizeReadingText(value) {
  const normalized = String(value ?? "")
    .replace(/\r\n?/gu, "\n")
    .replace(/[\u00a0\t ]+/gu, " ")
    .replace(/([\p{Script=Han}])[ \t\u00a0]+(?=[\p{Script=Han}])/gu, "$1")
    .trim();
  if (!normalized) return "";

  const paragraphs = normalized.split(/\n[ \t]*\n+/gu);
  return paragraphs
    .map((paragraph) => {
      const lines = paragraph.split("\n").map((line) => line.trim()).filter(Boolean);
      return lines.reduce((joined, line, index) => {
        if (index === 0) return line;
        const previousChar = Array.from(joined).at(-1) || "";
        const nextChar = Array.from(line)[0] || "";
        const latinWordBoundary = /[A-Za-z0-9]$/u.test(previousChar) && /^[A-Za-z0-9]/u.test(nextChar);
        return `${joined}${latinWordBoundary ? " " : ""}${line}`;
      }, "");
    })
    .filter(Boolean)
    .join("\n\n");
}

function translationKey(value, source, target) {
  return `${source}|${target}|${normalizeTranslationText(value)}`;
}

async function translateText(value, target, source = "zh-CN") {
  const text = normalizeTranslationText(value);
  if (!text) return "";
  const key = translationKey(text, source, target);
  if (state.translationCache.has(key)) return state.translationCache.get(key);
  if (state.translationPending.has(key)) return state.translationPending.get(key);
  const pending = (async () => {
    const localWordKey = `${source}|${target}|${text.toLocaleLowerCase()}`;
    if (LOCAL_WORD_TRANSLATIONS[localWordKey]) return LOCAL_WORD_TRANSLATIONS[localWordKey];
    if (source === "zh-CN" && LOCAL_TRANSLATIONS[text]?.[target]) return LOCAL_TRANSLATIONS[text][target];
    const url = new URL(TRANSLATION_ENDPOINT);
    url.searchParams.set("q", text.slice(0, 500));
    url.searchParams.set("langpair", `${source}|${target}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`translation_${response.status}`);
    const data = await response.json();
    const translated = normalizeTranslationText(data.responseData?.translatedText || "");
    if (!translated || translated.startsWith("[翻译系统")) throw new Error("translation_empty");
    return translated;
  })();
  state.translationPending.set(key, pending);
  try {
    const translated = await pending;
    state.translationCache.set(key, translated);
    return translated;
  } finally {
    state.translationPending.delete(key);
  }
}

function segmentText(value, locale = "zh-CN") {
  if (typeof Intl.Segmenter === "function") return Array.from(new Intl.Segmenter(locale, { granularity: "word" }).segment(value), (part) => part.segment);
  return Array.from(value);
}

function appendSourceToken(fragment, segment) {
  if (!segment) return;
  if (segment.includes("\n")) {
    const parts = segment.split("\n");
    parts.forEach((part, index) => { appendSourceToken(fragment, part); if (index < parts.length - 1) fragment.append(document.createElement("br")); });
    return;
  }
  const token = document.createElement("span");
  token.className = "text-token";
  token.dataset.tokenText = segment;
  for (const char of Array.from(segment)) {
    const span = document.createElement("span");
    span.className = "text-char";
    span.dataset.char = char;
    span.textContent = char;
    token.append(span);
  }
  fragment.append(token);
}

function appendTranslationTokens(container, value, lang) {
  container.replaceChildren();
  const locale = lang === "ja" ? "ja-JP" : "en-US";
  for (const segment of segmentText(value, locale)) {
    if (/^\s+$/u.test(segment)) { container.append(document.createTextNode(segment)); continue; }
    const token = document.createElement("span");
    token.className = "translation-token";
    token.dataset.tokenText = segment;
    token.dataset.translationLang = lang;
    token.textContent = segment;
    if (lang === "ja") {
      const reading = document.createElement("span");
      reading.className = "translation-token-reading";
      reading.hidden = true;
      reading.textContent = JAPANESE_READINGS[normalizeTranslationText(segment)] || "";
      token.append(reading);
    }
    container.append(token);
  }
}

function appendTranslationSourceTokens(container, value) {
  const pinyinElement = container === translationSource ? translationSourcePinyin : null;
  if (pinyinElement) hideInlineTranslationPinyin();
  container.replaceChildren();
  for (const segment of segmentText(value, "zh-CN")) {
    if (/^\s+$/u.test(segment)) {
      container.append(document.createTextNode(segment));
      continue;
    }
    const token = document.createElement("span");
    token.className = "translation-source-token";
    token.dataset.tokenText = segment;
    token.textContent = segment;
    container.append(token);
  }
  if (pinyinElement) container.append(pinyinElement);
}

function meaningfulToken(value) {
  return normalizeTranslationText(value).replace(/[\p{P}\p{S}]+/gu, "").toLocaleLowerCase();
}

const CHINESE_EQUIVALENCE_GROUPS = [
  ["演化", "进化"],
  ["幽默感", "幽默"],
  ["笑", "笑声"],
  ["内容", "內容"],
  ["科学", "科學"],
  ["学习", "學習"],
  ["学生", "學生"],
  ["中文", "中国語", "中國語"],
];
const CHINESE_EQUIVALENCE = new Map(CHINESE_EQUIVALENCE_GROUPS.flatMap((group) => group.map((value) => [value, group[0]])));

function chineseStem(value) {
  const token = meaningfulToken(value);
  return CHINESE_EQUIVALENCE.get(token) || token;
}

function comparableToken(value, locale = "en-US") {
  let token = meaningfulToken(value).replace(/\s+/gu, "");
  if (locale.startsWith("zh")) return chineseStem(token);
  if (locale.startsWith("en")) {
    token = token.normalize("NFKD").replace(/[\u0300-\u036f]/gu, "");
    token = token.replace(/(?:'s|s)$/u, "");
    token = token.replace(/our$/u, "or").replace(/isation$/u, "ization").replace(/ise$/u, "ize");
  }
  return token;
}

function englishForms(value) {
  const token = comparableToken(value, "en-US");
  const forms = new Set([token]);
  if (token.length < 5) return forms;
  for (const suffix of ["ization", "ation", "ment", "ness", "ingly", "edly", "ary", "ity", "ing", "ed", "ly", "es", "s"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) {
      const stem = token.slice(0, -suffix.length);
      forms.add(stem);
      if (["ing", "ed", "ingly", "edly"].includes(suffix)) forms.add(`${stem}e`);
    }
  }
  return forms;
}

const ALIGNMENT_STOPWORDS = {
  "en-US": new Set(["a", "an", "and", "are", "as", "at", "be", "for", "in", "is", "it", "of", "on", "or", "the", "to", "was", "were"]),
  "ja-JP": new Set(["が", "けど", "こと", "これ", "さ", "し", "その", "たち", "だ", "で", "です", "と", "の", "は", "へ", "ほしい", "い", "ます", "まし", "も", "や", "よ", "ら", "り", "る", "れ", "んで", "を"]),
};

function meaningfulTokenElements(selector, locale = "zh-CN") {
  const stopwords = ALIGNMENT_STOPWORDS[locale] || new Set();
  return Array.from(readerStage.querySelectorAll(selector)).filter((element) => {
    const value = meaningfulToken(element.dataset.tokenText || element.textContent);
    return value && !stopwords.has(value.toLocaleLowerCase());
  });
}

function clearLinkedHighlights() {
  readerStage.querySelectorAll(".is-linked-hover").forEach((element) => element.classList.remove("is-linked-hover"));
}

function clearTranslationReadings() {
  readerStage.querySelectorAll(".translation-token.has-reading").forEach((token) => token.classList.remove("has-reading"));
  readerStage.querySelectorAll(".translation-token-reading").forEach((reading) => { reading.hidden = true; });
}

function showJapaneseReading(token) {
  if (!state.japaneseEnabled) return;
  const reading = token.querySelector(".translation-token-reading");
  if (!reading?.textContent) return;
  clearTranslationReadings();
  token.classList.add("has-reading");
  reading.hidden = false;
}

function revealLinkedJapaneseReadings() {
  if (!state.japaneseEnabled) return;
  readerStage.querySelectorAll(".translation-token.is-linked-hover[data-translation-lang='ja']").forEach((token) => {
    const reading = token.querySelector(".translation-token-reading");
    if (reading?.textContent) {
      token.classList.add("has-reading");
      reading.hidden = false;
    }
  });
}

function highlightMatchingTokens(selector, value, locale = "en-US") {
  const terms = segmentText(normalizeTranslationText(value), locale).map((term) => comparableToken(term, locale)).filter((term) => term.length > 0);
  let matches = 0;
  readerStage.querySelectorAll(selector).forEach((token) => {
    const tokenValue = comparableToken(token.dataset.tokenText || token.textContent, locale);
    if (terms.some((term) => term === tokenValue || (term.length > 2 && tokenValue.length > 2 && (term.includes(tokenValue) || tokenValue.includes(term))))) {
      token.classList.add("is-linked-hover");
      matches += 1;
    }
  });
  return matches;
}

function hanOverlapRatio(first, second) {
  const firstHan = new Set(Array.from(first).filter(isHan));
  const secondHan = new Set(Array.from(second).filter(isHan));
  if (!firstHan.size || !secondHan.size) return 0;
  const overlap = Array.from(firstHan).filter((char) => secondHan.has(char)).length;
  return overlap / Math.min(firstHan.size, secondHan.size);
}

function alignmentScore(sourceValue, translatedValue, targetValue, locale) {
  const translated = comparableToken(translatedValue, locale);
  const target = comparableToken(targetValue, locale);
  if (!translated || !target) return 0;
  if (translated === target) return 5;
  if (translated.length > 2 && target.length > 2 && (translated.includes(target) || target.includes(translated))) return 4;
  if (locale === "en-US") {
    const translatedForms = englishForms(translatedValue);
    const targetForms = englishForms(targetValue);
    if (Array.from(translatedForms).some((form) => targetForms.has(form))) return 3;
    const longestPrefix = Math.max(...Array.from(translatedForms, (first) => Math.max(...Array.from(targetForms, (second) => {
      let index = 0;
      while (first[index] && first[index] === second[index]) index += 1;
      return index;
    }))));
    if (longestPrefix >= 5) return 2;
  }
  if (locale === "ja-JP" && hanOverlapRatio(translatedValue, targetValue) >= 0.5) return 3;
  if (locale === "ja-JP" && hanOverlapRatio(sourceValue, targetValue) >= 0.5) return 2;
  return 0;
}

function invalidateTranslationAlignment() {
  state.alignmentContext = null;
  state.alignmentPromise = null;
  state.alignmentMaps = null;
}

function buildTranslationAlignment(targetLang) {
  const targetSelector = `.translation-token[data-translation-lang='${targetLang === "en" ? "en" : "ja"}']`;
  const targetLocale = targetLang === "en" ? "en-US" : "ja-JP";
  const sourceTokens = meaningfulTokenElements(".translation-source-token");
  const targetTokens = meaningfulTokenElements(targetSelector, targetLocale);
  if (!sourceTokens.length || !targetTokens.length) return Promise.resolve({ sourceToTarget: new Map(), targetToSource: new Map() });
  const sourceValues = sourceTokens.map((item) => item.dataset.tokenText || item.textContent);
  return Promise.all(sourceValues.map((value) => translateText(value, targetLang).catch(() => ""))).then((translations) => {
    const pairs = [];
    sourceValues.forEach((sourceValue, sourceIndex) => {
      targetTokens.forEach((targetToken, targetIndex) => {
        const score = alignmentScore(sourceValue, translations[sourceIndex], targetToken.dataset.tokenText || targetToken.textContent, targetLocale);
        if (score >= 3) pairs.push({ sourceIndex, targetIndex, score });
      });
    });
    pairs.sort((first, second) => second.score - first.score || Math.abs(first.sourceIndex - first.targetIndex) - Math.abs(second.sourceIndex - second.targetIndex));
    const usedSources = new Set();
    const usedTargets = new Set();
    const sourceToTarget = new Map();
    const targetToSource = new Map();
    for (const pair of pairs) {
      if (usedSources.has(pair.sourceIndex) || usedTargets.has(pair.targetIndex)) continue;
      usedSources.add(pair.sourceIndex);
      usedTargets.add(pair.targetIndex);
      sourceToTarget.set(sourceTokens[pair.sourceIndex], targetTokens[pair.targetIndex]);
      targetToSource.set(targetTokens[pair.targetIndex], sourceTokens[pair.sourceIndex]);
    }
    return { sourceToTarget, targetToSource };
  });
}

function prepareTranslationAlignment(context) {
  if (!context || state.translationContext !== context) return Promise.resolve(null);
  if (state.alignmentContext === context && state.alignmentPromise) return state.alignmentPromise;
  state.alignmentContext = context;
  const languages = state.japaneseEnabled ? ["en", "ja"] : ["en"];
  state.alignmentPromise = Promise.all(languages.map(async (lang) => [lang, await buildTranslationAlignment(lang)])).then((entries) => {
    if (state.translationContext !== context) return null;
    state.alignmentMaps = Object.fromEntries(entries);
    return state.alignmentMaps;
  }).catch(() => null);
  return state.alignmentPromise;
}

function sourceTokenElementForValue(value) {
  const comparable = comparableToken(value, "zh-CN");
  return meaningfulTokenElements(".translation-source-token").find((token) => comparableToken(token.dataset.tokenText || token.textContent, "zh-CN") === comparable) || null;
}

async function highlightContextualFallback(token, targetLang, requestId) {
  if (targetLang === "ja" && !state.japaneseEnabled) return null;
  const context = state.translationContext;
  const maps = await prepareTranslationAlignment(context);
  if (requestId !== state.hoverRequestId || state.translationContext !== context) return null;
  const mapping = maps?.[targetLang];
  const sourceToken = token.classList.contains("translation-token") ? mapping?.targetToSource.get(token) : sourceTokenElementForValue(token.dataset.tokenText || token.textContent);
  const targetToken = sourceToken ? mapping?.sourceToTarget.get(sourceToken) : null;
  if (sourceToken) {
    sourceToken.classList.add("is-linked-hover");
    highlightMatchingTokens(".text-token", sourceToken.dataset.tokenText || sourceToken.textContent, "zh-CN");
  }
  if (targetToken) targetToken.classList.add("is-linked-hover");
  return sourceToken;
}

function makeTextAnchor(elements) {
  const list = Array.from(elements).filter(Boolean);
  if (list.length === 1) return list[0];
  if (!list.length) return null;
  return {
    getBoundingClientRect() {
      const rects = list.map((element) => element.getBoundingClientRect());
      const left = Math.min(...rects.map((rect) => rect.left));
      const right = Math.max(...rects.map((rect) => rect.right));
      const top = Math.min(...rects.map((rect) => rect.top));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      return { left, right, top, bottom, width: right - left, height: bottom - top };
    },
  };
}

function findLinkedTextToken(value) {
  return findLinkedToken(".text-token", value);
}

function findLinkedToken(selector, value) {
  const locale = selector.includes("translation-source") || selector.includes("text-token") ? "zh-CN" : "en-US";
  const target = comparableToken(value, locale).replace(/\s+/gu, "");
  if (!target) return null;
  const candidates = Array.from(readerStage.querySelectorAll(selector));
  for (let start = 0; start < candidates.length; start += 1) {
    let combined = "";
    for (let end = start; end < candidates.length && combined.length <= target.length; end += 1) {
      combined += comparableToken(candidates[end].dataset.tokenText || candidates[end].textContent, locale).replace(/\s+/gu, "");
      if (combined === target) return makeTextAnchor(candidates.slice(start, end + 1));
      if (!target.startsWith(combined)) break;
    }
  }
  return null;
}

function findLinkedSourceToken(value) {
  return findLinkedToken(".translation-source-token", value);
}

function hideInlineTranslationPinyin() {
  translationSourcePinyin.hidden = true;
  translationSourcePinyin.textContent = "";
  translationSourcePinyin.style.removeProperty("left");
  translationSourcePinyin.style.removeProperty("top");
  translationSource.classList.remove("has-inline-pinyin");
}

function showInlineTranslationPinyin(word, anchor) {
  const text = normalizeTranslationText(word);
  if (!anchor || !text || !Array.from(text).some(isHan)) {
    hideInlineTranslationPinyin();
    return;
  }
  popover.hidden = true;
  translationSource.classList.add("has-inline-pinyin");
  translationSourcePinyin.textContent = formatWordPinyin(text);
  translationSourcePinyin.hidden = false;
  const sourceRect = translationSource.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const pinyinWidth = translationSourcePinyin.offsetWidth;
  const centeredLeft = anchorRect.left - sourceRect.left + (anchorRect.width - pinyinWidth) / 2;
  const left = Math.min(Math.max(0, centeredLeft), Math.max(0, sourceRect.width - pinyinWidth - 10));
  const top = Math.max(3, anchorRect.top - sourceRect.top - 21);
  translationSourcePinyin.style.left = `${left}px`;
  translationSourcePinyin.style.top = `${top}px`;
  loadPinyin().then(() => {
    if (state.pinyinMode === "inline" && state.hoverPinyinWord === text && state.hoverPinyinAnchor === anchor) {
      translationSourcePinyin.textContent = formatWordPinyin(text);
      const updatedWidth = translationSourcePinyin.offsetWidth;
      const updatedSourceRect = translationSource.getBoundingClientRect();
      const updatedLeft = anchorRect.left - updatedSourceRect.left + (anchorRect.width - updatedWidth) / 2;
      translationSourcePinyin.style.left = `${Math.min(Math.max(0, updatedLeft), Math.max(0, updatedSourceRect.width - updatedWidth - 10))}px`;
    }
  });
}

function positionPinyinPopover(anchor) {
  const stageRect = readerStage.getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  const popoverWidth = Math.min(245, Math.max(116, popover.offsetWidth || 116));
  const minLeft = readerStage.scrollLeft + 12;
  const maxLeft = Math.max(minLeft, readerStage.scrollLeft + readerStage.clientWidth - popoverWidth - 12);
  const centeredLeft = rect.left - stageRect.left + readerStage.scrollLeft + (rect.width - popoverWidth) / 2;
  const left = Math.min(Math.max(minLeft, centeredLeft), maxLeft);
  const top = rect.top - stageRect.top + readerStage.scrollTop - popover.offsetHeight - 12;
  popover.style.left = `${left}px`;
  popover.style.top = `${Math.max(readerStage.scrollTop + 12, top)}px`;
  const tipLeft = Math.min(Math.max(18, rect.left - stageRect.left + readerStage.scrollLeft + rect.width / 2 - left - 5), popoverWidth - 18);
  popover.style.setProperty("--tip-left", `${tipLeft}px`);
}

function showWordPinyin(word) {
  const text = normalizeTranslationText(word);
  const sourceAnchor = findLinkedSourceToken(text);
  if (!sourceAnchor || !text || !Array.from(text).some(isHan)) {
    hideInlineTranslationPinyin();
    state.pinyinMode = null;
    state.hoverPinyinAnchor = null;
    state.hoverPinyinWord = "";
    return;
  }
  state.pinyinMode = "inline";
  state.hoverPinyinAnchor = sourceAnchor;
  state.hoverPinyinWord = text;
  showInlineTranslationPinyin(text, sourceAnchor);
}

async function highlightLinkedWord(token) {
  const context = state.translationContext;
  if (!context) return;
  const rawValue = normalizeTranslationText(token.dataset.tokenText || token.textContent);
  if (!meaningfulToken(rawValue)) return;
  clearLinkedHighlights();
  clearTranslationReadings();
  token.classList.add("is-linked-hover");
  const requestId = ++state.hoverRequestId;
  try {
    const lang = token.classList.contains("translation-token") ? token.dataset.translationLang : "zh-CN";
    if (lang === "zh-CN") {
      showWordPinyin(rawValue);
      highlightMatchingTokens(".text-token", rawValue, "zh-CN");
      highlightMatchingTokens(".translation-source-token", rawValue, "zh-CN");
      const sourceToken = sourceTokenElementForValue(rawValue);
      void prepareTranslationAlignment(context);
      const translationPromise = Promise.all([
        translateText(rawValue, "en"),
        state.japaneseEnabled ? translateText(rawValue, "ja") : Promise.resolve(""),
      ]);
      const [english, japanese] = await translationPromise;
      const maps = state.alignmentContext === context ? state.alignmentMaps : null;
      if (requestId !== state.hoverRequestId || state.translationContext !== context) return;
      const mappedEnglish = sourceToken && maps?.en?.sourceToTarget.get(sourceToken);
      const englishMatches = mappedEnglish ? (mappedEnglish.classList.add("is-linked-hover"), 1) : highlightMatchingTokens(".translation-token[data-translation-lang='en']", english, "en-US");
      const mappedJapanese = state.japaneseEnabled && sourceToken && maps?.ja?.sourceToTarget.get(sourceToken);
      const japaneseMatches = mappedJapanese ? (mappedJapanese.classList.add("is-linked-hover"), 1) : (state.japaneseEnabled ? highlightMatchingTokens(".translation-token[data-translation-lang='ja']", japanese, "ja-JP") : 0);
      if (!englishMatches) await highlightContextualFallback(token, "en", requestId);
      if (state.japaneseEnabled) {
        if (!japaneseMatches) await highlightContextualFallback(token, "ja", requestId);
        revealLinkedJapaneseReadings();
      }
    } else {
      if (lang === "ja" && state.japaneseEnabled) showJapaneseReading(token);
      const otherLang = lang === "en" ? (state.japaneseEnabled ? "ja" : null) : "en";
      const otherLocale = otherLang === "ja" ? "ja-JP" : "en-US";
      const alignmentPromise = prepareTranslationAlignment(context);
      const chinesePromise = translateText(rawValue, "zh-CN", lang).catch(() => "");
      const otherPromise = otherLang ? translateText(rawValue, otherLang, lang).catch(() => "") : Promise.resolve("");
      const chinese = await chinesePromise;
      if (requestId !== state.hoverRequestId || state.translationContext !== context) return;
      let maps = state.alignmentContext === context ? state.alignmentMaps : null;
      let mapping = maps?.[lang];
      let contextualSourceToken = mapping?.targetToSource.get(token) || null;
      let chineseMatches = 0;
      if (!contextualSourceToken && chinese) {
        chineseMatches = highlightMatchingTokens(".text-token", chinese, "zh-CN") + highlightMatchingTokens(".translation-source-token", chinese, "zh-CN");
        contextualSourceToken = sourceTokenElementForValue(chinese);
      }
      if (!contextualSourceToken && !chineseMatches) {
        maps = await alignmentPromise;
        if (requestId !== state.hoverRequestId || state.translationContext !== context) return;
        mapping = maps?.[lang];
        contextualSourceToken = mapping?.targetToSource.get(token) || null;
      }
      if (contextualSourceToken) {
        const sourceValue = contextualSourceToken.dataset.tokenText || contextualSourceToken.textContent;
        contextualSourceToken.classList.add("is-linked-hover");
        highlightMatchingTokens(".text-token", sourceValue, "zh-CN");
        highlightMatchingTokens(".translation-source-token", sourceValue, "zh-CN");
        showWordPinyin(sourceValue);
      } else if (!chineseMatches) {
        hideInlineTranslationPinyin();
      }
      const other = await otherPromise;
      if (requestId !== state.hoverRequestId || state.translationContext !== context) return;
      if (otherLang) {
        const mappedOther = contextualSourceToken && maps?.[otherLang]?.sourceToTarget.get(contextualSourceToken);
        const otherMatches = mappedOther ? (mappedOther.classList.add("is-linked-hover"), 1) : highlightMatchingTokens(`.translation-token[data-translation-lang='${otherLang}']`, other, otherLocale);
        if (!otherMatches && contextualSourceToken) await highlightContextualFallback(contextualSourceToken, otherLang, requestId);
      }
      if (state.japaneseEnabled) revealLinkedJapaneseReadings();
    }
  } catch {
    if (requestId === state.hoverRequestId) translationNote.textContent = languageText("这个词暂时无法同步翻译", "This word could not be linked", "この語を連動できません");
  }
}

function renderText() {
  const sheet = document.createElement("article");
  sheet.className = "text-sheet";
  sheet.style.setProperty("--text-font-size", `${state.textFontSize}px`);
  const content = document.createElement("div");
  content.className = "text-reading-content";
  content.setAttribute("aria-label", "可点击查看拼音的中文文本 / Chinese text; click for pinyin");
  const fragment = document.createDocumentFragment();
  for (const segment of segmentText(state.text.replace(/\r\n?/g, "\n"), "zh-CN")) appendSourceToken(fragment, segment);
  content.append(fragment);
  sheet.append(content);
  pages.replaceChildren(sheet);
  $("text-size-value").textContent = `${state.textFontSize}px`;
}

function updateReaderStatus() {
  const hanCount = countHanCharacters(state.text);
  $("text-reader-count").textContent = languageText(`${hanCount} 个汉字`, `${hanCount} Chinese characters`, `${hanCount} 個の漢字`);
  $("footer-status").textContent = languageText(`${hanCount} 个汉字 · 点击文字查看拼音`, `${hanCount} characters · Tap for pinyin`, `${hanCount}文字 · タップでピンイン`);
}

function clearTranslationSelection() {
  readerStage.querySelectorAll(".is-translation-source").forEach((element) => element.classList.remove("is-translation-source"));
}

function hideTranslationPopover() {
  window.clearTimeout(state.selectionTimer);
  state.pendingSelectionData = null;
  translationPopover.hidden = true;
  state.translationContext = null;
  invalidateTranslationAlignment();
  state.hoverRequestId += 1;
  clearTranslationSelection();
  clearLinkedHighlights();
  hideHoverPinyin();
  translationWarning.hidden = true;
}

function translationRows() {
  return Array.from(translationPopover.querySelectorAll(".translation-row"));
}

function translationHint() {
  return state.japaneseEnabled
    ? languageText("停留在任意词上，三种语言会同步高亮", "Hover a word to link all three languages", "語句にカーソルを合わせると3言語が連動")
    : languageText("停留在中文或英文词上，中英同步高亮", "Hover a word to link Chinese and English");
}

function updateJapaneseToggle() {
  document.body.classList.toggle("japanese-enabled", state.japaneseEnabled);
  document.title = languageText("超棒的Ms.Tian中文阅读助手", "Ms. Tian’s Awesome Chinese Reading Assistant", "中文読書アシスタント");
  japaneseToggle.classList.toggle("is-on", state.japaneseEnabled);
  japaneseToggle.classList.toggle("is-off", !state.japaneseEnabled);
  japaneseToggle.setAttribute("aria-checked", String(state.japaneseEnabled));
  japaneseToggle.title = state.japaneseEnabled ? "关闭日语显示 / Turn off Japanese" : "开启日语显示 / Turn on Japanese";
  japaneseToggle.setAttribute("aria-label", state.japaneseEnabled ? "关闭日语翻译 / Turn off Japanese translation" : "开启日语翻译 / Turn on Japanese translation");
}

function updateJapaneseRowVisibility() {
  const row = translationPopover.querySelector(".translation-row[data-translation-lang='ja']");
  if (row) row.hidden = !state.japaneseEnabled;
}

async function populateJapaneseTranslation(context) {
  if (!context || !state.japaneseEnabled || state.translationContext !== context) return;
  const result = await translateText(context.selectedText, "ja").then((value) => ({ status: "fulfilled", value })).catch((error) => ({ status: "rejected", error }));
  if (state.translationContext !== context || !state.japaneseEnabled) return;
  const row = translationPopover.querySelector(".translation-row[data-translation-lang='ja']");
  if (row) row.hidden = false;
  if (result.status === "fulfilled") {
    appendTranslationTokens($("translation-ja"), result.value, "ja");
    invalidateTranslationAlignment();
    void prepareTranslationAlignment(context);
  } else {
    $("translation-ja").textContent = languageText("暂时无法获取日语", "Japanese unavailable", "日本語を取得できません");
    translationNote.textContent = languageText("日语翻译暂时不可用，请稍后再试", "Japanese is temporarily unavailable", "日本語を取得できません。後でもう一度お試しください");
  }
  positionTranslationPopover(context.rect);
}

function setJapaneseEnabled(enabled) {
  state.japaneseEnabled = Boolean(enabled);
  updateJapaneseToggle();
  updateDocumentCard();
  updateReaderStatus();
  updateTextInputState(quickTextInput, $("quick-text-count"), quickTextStart);
  updateTextInputState(dialogTextInput, $("dialog-text-count"), dialogTextStart);
  updateJapaneseRowVisibility();
  clearLinkedHighlights();
  clearTranslationReadings();
  state.hoverRequestId += 1;
  invalidateTranslationAlignment();
  if (!state.japaneseEnabled) $("translation-ja").replaceChildren();
  if (state.translationContext && !translationPopover.hidden) {
    translationNote.textContent = translationHint();
    if (state.japaneseEnabled) {
      $("translation-ja").replaceChildren(document.createTextNode(languageText("正在翻译…", "Translating…", "翻訳中…")));
      void populateJapaneseTranslation(state.translationContext);
    } else {
      positionTranslationPopover(state.translationContext.rect);
    }
  }
}

function hasBreakBetweenSpans(selectedSpans) {
  if (selectedSpans.length < 2) return false;
  const range = document.createRange();
  range.setStartBefore(selectedSpans[0]);
  range.setEndAfter(selectedSpans.at(-1));
  return Boolean(range.cloneContents().querySelector("br"));
}

function isTranslationSelectionTooLong(selectionData) {
  const textLength = Array.from(selectionData.selectedText || "").length;
  return Boolean(selectionData.hasParagraphBreak || hasBreakBetweenSpans(selectionData.selectedSpans || []) || textLength > MAX_TRANSLATION_CHARS || (selectionData.selectedSpans || []).length > MAX_TRANSLATION_CHARS);
}

function showTranslationLengthWarning(selectionData) {
  state.translationContext = null;
  state.hoverRequestId += 1;
  clearLinkedHighlights();
  hidePopover();
  clearTranslationSelection();
  selectionData.selectedSpans.forEach((span) => span.classList.add("is-translation-source"));
  translationSource.replaceChildren();
  translationWarning.hidden = false;
  const selectedLength = Array.from(selectionData.selectedText || "").length;
  translationWarning.textContent = languageText(
    `已选择 ${selectedLength} 字。内容较长，请少选中一点（建议不超过 ${MAX_TRANSLATION_CHARS} 字）。`,
    `${selectedLength} characters selected. Please choose a shorter line (up to ${MAX_TRANSLATION_CHARS} characters).`,
    `${selectedLength}文字を選択しました。もう少し短く選択してください（${MAX_TRANSLATION_CHARS}文字以内）。`,
  );
  translationRows().forEach((row) => { row.hidden = true; });
  translationNote.textContent = state.japaneseEnabled
    ? languageText("缩小选区后，英文和日语翻译会显示在这里", "Shorten the selection to see English and Japanese", "選択範囲を短くすると英語と日本語を表示します")
    : languageText("缩小选区后，英文翻译会显示在这里", "Shorten the selection to see the English translation");
  translationPopover.hidden = false;
  positionTranslationPopover(selectionData.rect);
}

function positionTranslationPopover(rect) {
  const stageRect = readerStage.getBoundingClientRect();
  const panelWidth = Math.min(980, Math.max(250, readerStage.clientWidth - 24));
  translationPopover.style.width = `${panelWidth}px`;
  const panelHeight = translationPopover.offsetHeight || 212;
  const maxLeft = readerStage.scrollLeft + readerStage.clientWidth - panelWidth - 12;
  const left = Math.min(Math.max(readerStage.scrollLeft + 12, rect.left - stageRect.left + readerStage.scrollLeft), Math.max(readerStage.scrollLeft + 12, maxLeft));
  let top = rect.bottom - stageRect.top + readerStage.scrollTop + 15;
  const bottomLimit = readerStage.scrollTop + readerStage.clientHeight - panelHeight - 12;
  if (top > bottomLimit) top = rect.top - stageRect.top + readerStage.scrollTop - panelHeight - 15;
  translationPopover.style.left = `${left}px`;
  translationPopover.style.top = `${Math.max(readerStage.scrollTop + 12, top)}px`;
}

function getTextSelection() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const anchor = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  const root = anchor?.closest?.(".text-reading-content");
  if (!root) return null;
  const spans = Array.from(root.querySelectorAll(".text-char"));
  const selectedSpans = spans.filter((span) => { try { return range.intersectsNode(span); } catch { return false; } });
  if (!selectedSpans.length) return null;
  const rawSelectedText = selection.toString();
  const selectedText = normalizeTranslationText(rawSelectedText) || normalizeTranslationText(selectedSpans.map((span) => span.dataset.char).join(""));
  if (!selectedText) return null;
  const rect = range.getBoundingClientRect();
  return { selectedText, selectedSpans, rect, hasParagraphBreak: /\r?\n\s*\r?\n/u.test(rawSelectedText) };
}

async function showTranslationForData(selectionData) {
  if (isTranslationSelectionTooLong(selectionData)) {
    showTranslationLengthWarning(selectionData);
    return;
  }
  const context = { ...selectionData, id: Symbol("translation") };
  state.translationContext = context;
  clearTranslationSelection();
  clearLinkedHighlights();
  hidePopover();
  selectionData.selectedSpans.forEach((span) => span.classList.add("is-translation-source"));
  appendTranslationSourceTokens(translationSource, selectionData.selectedText);
  translationWarning.hidden = true;
  translationRows().forEach((row) => { row.hidden = row.dataset.translationLang === "ja" && !state.japaneseEnabled; });
  $("translation-en").replaceChildren(document.createTextNode(languageText("正在翻译…", "Translating…")));
  $("translation-ja").replaceChildren(state.japaneseEnabled ? document.createTextNode(languageText("正在翻译…", "Translating…", "翻訳中…")) : document.createDocumentFragment());
  translationNote.textContent = translationHint();
  translationPopover.hidden = false;
  positionTranslationPopover(selectionData.rect);
  const [englishResult, japaneseResult] = await Promise.allSettled([
    translateText(selectionData.selectedText, "en"),
    state.japaneseEnabled ? translateText(selectionData.selectedText, "ja") : Promise.resolve(""),
  ]);
  if (state.translationContext !== context) return;
  if (englishResult.status === "fulfilled") appendTranslationTokens($("translation-en"), englishResult.value, "en"); else $("translation-en").textContent = languageText("暂时无法获取英文", "English unavailable");
  if (state.japaneseEnabled) {
    if (japaneseResult.status === "fulfilled") appendTranslationTokens($("translation-ja"), japaneseResult.value, "ja"); else $("translation-ja").textContent = languageText("暂时无法获取日语", "Japanese unavailable", "日本語を取得できません");
  }
  invalidateTranslationAlignment();
  void prepareTranslationAlignment(context);
  if (englishResult.status === "rejected" || (state.japaneseEnabled && japaneseResult.status === "rejected")) translationNote.textContent = languageText("部分翻译暂时不可用，请稍后再试", "Some translations are temporarily unavailable", "一部の翻訳を取得できません。後でもう一度お試しください");
  positionTranslationPopover(selectionData.rect);
}

function scheduleSelectionTranslation(selectionData = null) {
  window.clearTimeout(state.selectionTimer);
  if (selectionData?.selectedSpans?.length) state.pendingSelectionData = selectionData;
  state.selectionTimer = window.setTimeout(() => {
    const pendingSelection = state.pendingSelectionData || getTextSelection();
    state.pendingSelectionData = null;
    if (pendingSelection) void showTranslationForData(pendingSelection);
  }, SELECTION_TRANSLATION_DELAY);
}

function showPopover(span) {
  const char = span.dataset.char;
  $("popover-char").textContent = char === " " ? "·" : char;
  $("popover-pinyin").textContent = formatPinyin(char);
  $("popover-foot").textContent = isHan(char)
    ? languageText("点击其他文字继续阅读", "Click another character to continue", "別の文字をクリックして続ける")
    : languageText("这是标点或拉丁字符", "Punctuation or Latin character");
  popover.hidden = false;
  state.pinyinMode = "click";
  state.hoverPinyinAnchor = null;
  state.hoverPinyinWord = "";
  popover.style.removeProperty("--tip-left");
  const stageRect = readerStage.getBoundingClientRect();
  const rect = span.getBoundingClientRect();
  const popoverWidth = 116;
  const left = Math.min(Math.max(readerStage.scrollLeft + 12, rect.left - stageRect.left + readerStage.scrollLeft - 15), Math.max(readerStage.scrollLeft + 12, readerStage.scrollLeft + readerStage.clientWidth - popoverWidth - 12));
  const aboveTop = rect.top - stageRect.top + readerStage.scrollTop - popover.offsetHeight - 12;
  popover.style.left = `${left}px`;
  popover.style.top = `${Math.max(readerStage.scrollTop + 12, aboveTop)}px`;
  if (state.selectedSpan) state.selectedSpan.classList.remove("is-selected");
  state.selectedSpan = span;
  span.classList.add("is-selected");
  loadPinyin().then(() => { if (state.selectedSpan === span) $("popover-pinyin").textContent = formatPinyin(char); });
}

function hidePopover() {
  popover.hidden = true;
  hideInlineTranslationPinyin();
  if (state.selectedSpan) state.selectedSpan.classList.remove("is-selected");
  state.selectedSpan = null;
  state.pinyinMode = null;
  state.hoverPinyinAnchor = null;
  state.hoverPinyinWord = "";
}

function hideHoverPinyin() {
  const mode = state.pinyinMode;
  hideInlineTranslationPinyin();
  if (mode === "inline") {
    state.pinyinMode = null;
    state.hoverPinyinAnchor = null;
    state.hoverPinyinWord = "";
    return;
  }
  if (mode !== "hover") return;
  const clickedSpan = state.selectedSpan;
  state.hoverPinyinAnchor = null;
  state.hoverPinyinWord = "";
  if (clickedSpan) {
    state.pinyinMode = null;
    showPopover(clickedSpan);
    return;
  }
  popover.hidden = true;
  state.pinyinMode = null;
}

async function startTextReading(value) {
  const text = normalizeReadingText(value);
  if (!text) return;
  state.text = text;
  state.selectedSpan = null;
  hidePopover();
  hideTranslationPopover();
  emptyState.hidden = true;
  reader.hidden = false;
  renderText();
  updateDocumentCard();
  updateReaderStatus();
  $("view-title").textContent = languageText("超棒的Ms.Tian中文阅读助手", "Ms. Tian’s Awesome Chinese Reading Assistant", "中文読書アシスタント");
  readerStage.scrollTo({ top: 0, left: 0, behavior: "auto" });
}

function openTextDialog() {
  dialogTextInput.value = state.text || quickTextInput.value;
  updateTextInputState(dialogTextInput, $("dialog-text-count"), dialogTextStart);
  textDialog.showModal();
  window.requestAnimationFrame(() => dialogTextInput.focus());
}

function changeTextSize(delta) {
  state.textFontSize = Math.min(40, Math.max(18, state.textFontSize + delta));
  const sheet = pages.querySelector(".text-sheet");
  if (sheet) sheet.style.setProperty("--text-font-size", `${state.textFontSize}px`);
  $("text-size-value").textContent = `${state.textFontSize}px`;
}

quickTextInput.addEventListener("input", () => updateTextInputState(quickTextInput, $("quick-text-count"), quickTextStart));
quickTextStart.addEventListener("click", () => { void startTextReading(quickTextInput.value); });
$("open-text-dialog").addEventListener("click", openTextDialog);
$("edit-text").addEventListener("click", openTextDialog);
$("close-text-dialog").addEventListener("click", () => textDialog.close());
dialogTextInput.addEventListener("input", () => updateTextInputState(dialogTextInput, $("dialog-text-count"), dialogTextStart));
$("text-dialog-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!dialogTextInput.value.trim()) return;
  await startTextReading(dialogTextInput.value);
  quickTextInput.value = dialogTextInput.value;
  updateTextInputState(quickTextInput, $("quick-text-count"), quickTextStart);
  textDialog.close();
});
$("text-size-down").addEventListener("click", () => changeTextSize(-2));
$("text-size-up").addEventListener("click", () => changeTextSize(2));
$("translation-close").addEventListener("click", hideTranslationPopover);
$("clear-document").addEventListener("click", () => {
  state.text = "";
  pages.replaceChildren();
  hidePopover();
  hideTranslationPopover();
  updateDocumentCard();
  emptyState.hidden = false;
  reader.hidden = true;
  $("view-title").textContent = languageText("超棒的Ms.Tian中文阅读助手", "Ms. Tian’s Awesome Chinese Reading Assistant", "中文読書アシスタント");
  $("footer-status").textContent = languageText("准备就绪", "Ready", "準備完了");
});

readerStage.addEventListener("pointerdown", (event) => {
  state.pendingSelectionData = null;
  window.clearTimeout(state.selectionTimer);
  const char = event.target.closest?.(".text-reading-content .text-char");
  state.dragSelection = char ? { anchor: char, x: event.clientX, y: event.clientY } : null;
}, true);
readerStage.addEventListener("pointerup", (event) => {
  const drag = state.dragSelection;
  state.dragSelection = null;
  const target = event.target.closest?.(".text-reading-content .text-char");
  if (!drag || !target || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
  const root = target.closest(".text-reading-content");
  if (!root || drag.anchor.closest(".text-reading-content") !== root) return;
  const chars = Array.from(root.querySelectorAll(".text-char"));
  const startIndex = chars.indexOf(drag.anchor);
  const endIndex = chars.indexOf(target);
  if (startIndex < 0 || endIndex < 0) return;
  const [from, to] = startIndex <= endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
  const selectedSpans = chars.slice(from, to + 1);
  const firstRect = selectedSpans[0].getBoundingClientRect();
  const lastRect = selectedSpans.at(-1).getBoundingClientRect();
  state.suppressNextClick = true;
  window.setTimeout(() => { state.suppressNextClick = false; }, 250);
  scheduleSelectionTranslation({
    selectedText: normalizeTranslationText(selectedSpans.map((span) => span.dataset.char).join("")),
    selectedSpans,
    hasParagraphBreak: false,
    rect: { left: Math.min(firstRect.left, lastRect.left), right: Math.max(firstRect.right, lastRect.right), top: Math.min(firstRect.top, lastRect.top), bottom: Math.max(firstRect.bottom, lastRect.bottom) },
  });
}, true);
readerStage.addEventListener("click", (event) => {
  if (state.suppressNextClick) { state.suppressNextClick = false; return; }
  const span = event.target.closest(".text-char");
  const selection = window.getSelection();
  const hasSelection = Boolean(selection && !selection.isCollapsed);
  if (span && !hasSelection) { hideTranslationPopover(); showPopover(span); }
  else if (!event.target.closest(".pinyin-popover, .translation-popover") && !hasSelection) { hidePopover(); hideTranslationPopover(); }
});
readerStage.addEventListener("pointerover", (event) => {
  const token = event.target.closest(".text-token, .translation-source-token, .translation-token");
  if (!token || !readerStage.contains(token)) return;
  if (event.relatedTarget && token.contains(event.relatedTarget)) return;
  window.clearTimeout(state.hoverTimer);
  state.hoverTimer = window.setTimeout(() => { void highlightLinkedWord(token); }, HOVER_HIGHLIGHT_DELAY);
});
readerStage.addEventListener("pointerout", (event) => {
  const token = event.target.closest(".text-token, .translation-source-token, .translation-token");
  if (!token || !readerStage.contains(token)) return;
  if (event.relatedTarget && token.contains(event.relatedTarget)) return;
  if (!event.relatedTarget || !event.relatedTarget.closest?.(".text-token, .translation-source-token, .translation-token")) {
    window.clearTimeout(state.hoverTimer);
    state.hoverRequestId += 1;
    clearLinkedHighlights();
    hideHoverPinyin();
  }
});
readerStage.addEventListener("mouseup", () => scheduleSelectionTranslation());
document.addEventListener("selectionchange", () => scheduleSelectionTranslation());
$("theme-toggle").addEventListener("click", () => {
  readerStage.classList.toggle("is-warm");
  const icon = $("theme-toggle").querySelector("svg");
  if (icon) icon.outerHTML = `<i data-lucide="${readerStage.classList.contains("is-warm") ? "moon" : "sun-medium"}"></i>`;
  if (window.lucide) window.lucide.createIcons();
});
japaneseToggle.addEventListener("click", () => setJapaneseEnabled(!state.japaneseEnabled));
window.addEventListener("resize", () => {
  if (state.translationContext && !translationPopover.hidden) positionTranslationPopover(state.translationContext.rect);
  if (state.pinyinMode === "inline" && state.hoverPinyinAnchor) showInlineTranslationPinyin(state.hoverPinyinWord, state.hoverPinyinAnchor);
});

updateJapaneseToggle();
updateJapaneseRowVisibility();
updateTextInputState(quickTextInput, $("quick-text-count"), quickTextStart);
updateTextInputState(dialogTextInput, $("dialog-text-count"), dialogTextStart);
updateDocumentCard();
