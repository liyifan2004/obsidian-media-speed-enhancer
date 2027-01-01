import { getLanguage } from "obsidian";

/**
 * i18n：按 Obsidian UI 语言返回文案。
 * getLanguage() 返回 Obsidian 当前界面语言（"en"、"zh-CN" 等），
 * 插件自动跟随，无需用户在设置里再选一次。
 */

const en = {
	cmdSkipBack: "Skip back {seconds} seconds",
	cmdSkipFwd: "Skip forward {seconds} seconds",
	cmdTempSpeed: "Temporary speed",
	cmdPlayPause: "Play / pause",
	ariaAnchor: "Current speed {rate} (click to open speed menu)",
	skipBackBtn: "Skip back {n} seconds",
	skipFwdBtn: "Skip forward {n} seconds",
	ariaTempSpeed: "Temporary speed (hold to apply, release to restore)",
	ariaPlayPause: "Play / pause",
	menuTitle: "Speed",
	menuEmptyTitle: "No custom speeds yet.",
	menuEmptyHint:
		"Add one number per line under Settings → Media Speed Enhancer → Custom speed list.",
	menuOpenSettings: "Open settings",
	btnSkipBack: "Skip back",
	btnSkipBackDesc: "Skip back {seconds} seconds on click",
	btnSkipFwd: "Skip forward",
	btnSkipFwdDesc: "Skip forward {seconds} seconds on click",
	btnTempSpeed: "Temporary speed",
	btnTempSpeedDesc: "Hold for temporary speed; release to restore",
	btnPlayPause: "Play / pause",
	btnPlayPauseDesc: "Add an extra play / pause button",
	headingButtons: "Buttons",
	headingButtonList: "Button list",
	labelBgOpacity: "Button background opacity",
	descBgOpacity: "0% fully transparent, 100% fully opaque.",
	labelHoverOpacity: "Button hover background opacity",
	descHoverOpacity: "Background opacity while hovering over a button.",
	enableBtnAria: "Enable {name}",
	moveUpAria: "Move {name} up",
	moveDownAria: "Move {name} down",
	dragHint: "Drag the handle or use the up / down arrows to reorder; tick to enable.",
	reset: "Reset",
	confirmReset: "Confirm reset",
	headingSpeed: "Speed",
	labelTempSpeed: "Temporary speed",
	descTempSpeed:
		"Speed used while holding the Temporary speed button (0.25–4, step 0.25).",
	resetTooltip: "Restore default",
	labelCustomSpeeds: "Custom speed list",
	descCustomSpeeds: "One number per line, range {min}-{max}. Saves when you leave the field.",
	labelGlobalSync: "Global speed sync",
	descGlobalSync: "When you change the speed of any media, sync it to all open media.",
	labelSkipSeconds: "Skip back / forward seconds",
	descSkipSeconds:
		"Seconds jumped by the skip back / forward buttons (1–60).",
	headingToolbar: "Toolbar",
	labelAutoHide: "Auto-hide toolbar",
	descAutoHide:
		"Desktop: enabled buttons show only while hovering over the current-speed button. Touch devices: enabled buttons always stay visible.",
	labelMinDuration: "Minimum duration filter",
	descMinDuration: "Only inject buttons into media longer than the given seconds, so short sound effects stay untouched.",
	labelMinDurationSeconds: "Minimum duration in seconds",
	descMinDurationSeconds:
		"Media shorter than this shows no buttons (1–3600). Turn on minimum duration filter first.",
	labelAutoPlayNext: "Auto-play next",
	descAutoPlayNext:
		"When the current audio ends, automatically scroll to and play the next audio in the same note.",
	labelSwitchChime: "Switch chime",
	descSwitchChime:
		"Play a short chime when auto-play moves to the next audio. Turn on auto-play next first.",
	labelTouch: "Touch optimization",
	descTouch:
		"Use touch input on touch screens; when off, buttons respond only to mouse clicks.",
	errSequentialPlay: "Could not play the next audio. Play it manually.",
	noticeSequentialNext: "Playing the next audio.",
	noticeSequentialEnabled:
		"Auto-play next is on: the next audio scrolls into view and plays when the current one ends.",
	noticeCustomSpeedsSaved: "Custom speed list saved.",
	errOpenSettings: "Open the plugin settings from Settings → Media Speed Enhancer.",
	errNotANumber: "Enter a number.",
	errOutOfRange: "Enter a number between {min} and {max}.",
	errOutOfRangeStep: "Enter a number between {min} and {max} (step {step}).",
	errCustomSpeedLineItem: 'line {line} ("{value}")',
	listSeparator: ", ",
	errCustomSpeedsInvalid:
		"These lines are not numbers between {min} and {max}: {lines}. Your changes are not saved.",
	errCustomSpeedsEmpty: "Enter at least one speed. Your changes are not saved.",
};

const zh: Record<keyof typeof en, string> = {
	cmdSkipBack: "后退 {seconds} 秒",
	cmdSkipFwd: "前进 {seconds} 秒",
	cmdTempSpeed: "临时加速",
	cmdPlayPause: "播放/暂停",
	ariaAnchor: "当前倍速 {rate}（点击打开倍速菜单）",
	skipBackBtn: "后退 {n} 秒",
	skipFwdBtn: "前进 {n} 秒",
	ariaTempSpeed: "临时加速（按住生效，松开恢复）",
	ariaPlayPause: "播放/暂停",
	menuTitle: "倍速",
	menuEmptyTitle: "还没有自定义倍速。",
	menuEmptyHint: "在 设置 → Media Speed Enhancer → 自定义倍速列表 里每行填一个数字。",
	menuOpenSettings: "打开设置",
	btnSkipBack: "后退",
	btnSkipBackDesc: "单击后退 {seconds} 秒",
	btnSkipFwd: "前进",
	btnSkipFwdDesc: "单击前进 {seconds} 秒",
	btnTempSpeed: "临时加速",
	btnTempSpeedDesc: "按住临时加速，松开恢复原倍速",
	btnPlayPause: "播放/暂停",
	btnPlayPauseDesc: "额外提供一个播放/暂停按钮",
	headingButtons: "按钮",
	headingButtonList: "按钮列表",
	labelBgOpacity: "按钮背景透明度",
	descBgOpacity: "0% 完全透明，100% 完全不透明。",
	labelHoverOpacity: "按钮悬停背景透明度",
	descHoverOpacity: "鼠标悬停在按钮上时的背景透明度。",
	enableBtnAria: "启用{name}",
	moveUpAria: "把「{name}」上移",
	moveDownAria: "把「{name}」下移",
	dragHint: "拖拽左侧手柄或点上下箭头调整顺序，勾选启用。",
	reset: "重置",
	confirmReset: "确认重置",
	headingSpeed: "倍速",
	labelTempSpeed: "临时加速",
	descTempSpeed: "按住「临时加速」按钮时使用的倍速（0.25–4，步进 0.25）。",
	resetTooltip: "还原默认值",
	labelCustomSpeeds: "自定义倍速列表",
	descCustomSpeeds: "每行一个数字，范围 {min}-{max}。离开输入框后自动保存。",
	labelGlobalSync: "全局倍速同步",
	descGlobalSync: "调整任意媒体的倍速时，自动同步到所有打开的媒体。",
	labelSkipSeconds: "后退 / 前进秒数",
	descSkipSeconds: "点击『后退』/『前进』按钮时跳转的秒数（1–60）。",
	headingToolbar: "工具栏",
	labelAutoHide: "工具栏自动隐藏",
	descAutoHide:
		"桌面端：鼠标悬停在当前倍速按钮上时展开已启用的按钮。触屏设备：始终展开已启用的按钮。",
	labelMinDuration: "最短时长过滤",
	descMinDuration: "开启后仅对超过指定秒数的媒体注入按钮，避免短音效被影响。",
	labelMinDurationSeconds: "最短时长秒数",
	descMinDurationSeconds: "低于此时长的媒体不显示任何按钮（1–3600）。需先开启「最短时长过滤」。",
	labelAutoPlayNext: "启用顺序播放",
	descAutoPlayNext: "开启后，当前音频播放完会自动播放同一笔记中的下一个音频，并把页面滚动到它。",
	labelSwitchChime: "切换音频提示音",
	descSwitchChime: "顺序播放切换到下一个音频时播放一声短促提示音。需先开启「启用顺序播放」。",
	labelTouch: "触摸优化",
	descTouch: "在触屏设备上用触摸操作按钮；关闭后只响应鼠标点击。",
	errSequentialPlay: "无法自动播放下一个音频，请手动播放。",
	noticeSequentialNext: "已自动播放下一个音频。",
	noticeSequentialEnabled: "顺序播放已开启：当前音频结束后会自动滚动并播放下一个音频。",
	noticeCustomSpeedsSaved: "自定义倍速列表已保存。",
	errOpenSettings: "请从 设置 → Media Speed Enhancer 打开插件设置。",
	errNotANumber: "请输入数字。",
	errOutOfRange: "请输入 {min} 到 {max} 之间的数字。",
	errOutOfRangeStep: "请输入 {min} 到 {max} 之间的数字（步长 {step}）。",
	errCustomSpeedLineItem: "第 {line} 行「{value}」",
	listSeparator: "、",
	errCustomSpeedsInvalid: "以下行不是 {min} 到 {max} 之间的数字：{lines}。当前输入未保存。",
	errCustomSpeedsEmpty: "至少输入一个倍速。当前输入未保存。",
};

const localeMap: Record<string, Partial<typeof en>> = {
	en,
	zh,
	"zh-cn": zh,
};

/** 取当前语言文案；支持 {name} 形式的变量插值。 */
export function t(key: keyof typeof en, vars?: Record<string, string | number>): string {
	const loc = getLanguage().toLowerCase();
	const dict = localeMap[loc] ?? localeMap[loc.split("-")[0]] ?? en;
	let s: string = dict[key] ?? en[key];
	if (vars) {
		for (const [k, v] of Object.entries(vars)) {
			s = s.split("{" + k + "}").join(String(v));
		}
	}
	return s;
}
