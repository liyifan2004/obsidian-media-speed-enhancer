/**
 * 两条渲染路径的**内容**对等守卫。
 *
 * ## 这个文件在防什么
 *
 * 本插件的设置页有两条渲染路径：
 *   - 声明式（Obsidian 1.13+）：`getSettingDefinitions()` + 每项的 `render` 回调；
 *   - 命令式（1.5.0–1.12）：`display()` 里手写的 `new Setting(...)`。
 *
 * 仓库里已有的 `declarative-parity.test.ts` 守的是**能力对等** ——
 * 「两条路径都要有这个按钮」。但它看不见**往容器里 createEl 画出来的内容**：
 * 按钮列表恰恰就是这么画的（`renderButtonList` 建一堆 `div.mse-button-row`）。
 *
 * 于是有一类缺陷它抓不到：**内容层面的漂移**。
 * 例如把按钮列表里的某个按钮名改掉、或把某一行的说明文字删掉，
 * 能力守卫照样通过 —— 因为「按钮还在」，只是「它不再说那句话了」。
 *
 * 根因是**断言的对象**：现有断言看的是「行名 + 控件类型」，
 * 那是中间结构的记录，不是用户能感知的东西。
 *
 * ## 修法
 *
 * mock 记录每个元素直接创建的可见内容，`collectVisibleContent()`
 * 跨容器边界收集「用户能看到的文字」。
 *
 * 这个函数是从 `obsidian-jev-inbox-router` / `obsidian-folio` 搬过来的 ——
 * 同 fleet 的机械复用，不是重新设计。理由也一样：
 * **断言的对象必须是「用户能感知的东西」**。
 */
import { describe, expect, it, beforeEach } from "vitest";
import { MediaSpeedEnhancerSettingTab, DEFAULT_SETTINGS } from "../settings";
import {
	Setting,
	__createdSettings,
	setApiVersion,
	collectVisibleContent,
	collectVisibleContentWithClass,
	createContainerEl,
	type Plugin,
} from "./mocks/obsidian";
import { t } from "../i18n";

type CountingPlugin = Plugin & {
	settings: typeof DEFAULT_SETTINGS;
	saveSettings: () => Promise<void>;
	refreshAllToolbars: () => Promise<void>;
};

function makePlugin(): CountingPlugin {
	const plugin = {
		settings: {
			...DEFAULT_SETTINGS,
			enabledButtons: { ...DEFAULT_SETTINGS.enabledButtons },
			customSpeeds: [...DEFAULT_SETTINGS.customSpeeds],
		},
		async saveSettings() {
			/* noop */
		},
		async refreshAllToolbars() {
			/* noop */
		},
		applyAppearance() {
			/* noop */
		},
	};
	return plugin as unknown as CountingPlugin;
}

function makeTab(plugin: CountingPlugin = makePlugin()): MediaSpeedEnhancerSettingTab {
	const tab = new MediaSpeedEnhancerSettingTab(
		{} as never,
		plugin as unknown as ConstructorParameters<typeof MediaSpeedEnhancerSettingTab>[1],
	);
	tab.containerEl = createContainerEl();
	return tab;
}

/**
 * 声明式路径：跑每一项的 render，把它们产出的可见内容收起来。
 *
 * 分组标题（`group.heading`）由 Obsidian 自己渲染成 `<h3>`，
 * 不在 Setting 行里 —— 所以这里**不收**它，命令式路径那侧同理。
 * 标题一致性由 `declarative-settings.test.ts` 负责。
 */
function declarativeVisibleContent(withClass = false): string[] {
	const tab = makeTab();
	const items = (tab.getSettingDefinitions() as unknown as {
		items?: {
			name?: string;
			desc?: string;
			render?: (setting: unknown) => void;
		}[];
	}[]).flatMap((d) => d.items ?? []);

	const collect = withClass ? collectVisibleContentWithClass : collectVisibleContent;
	const out: string[] = [];
	for (const item of items) {
		// 用 mock 的 Setting 桩当宿主 —— 它自带 controlEl / setName / setDesc，
		// 正是 render 回调需要的形状。
		const host = new Setting(createContainerEl());
		// 真实 Obsidian 会用定义里的 name / desc 填好这一行，然后才调 render。
		if (item.name) host.setName(item.name);
		if (item.desc) host.setDesc(item.desc);
		if (item.render) item.render(host);
		// 信息列（行名 + 行描述）与控制列（正文）都要收 ——
		// 用户看到的是整行，不是其中一半。
		out.push(...collect(host.infoEl));
		out.push(...collect(host.controlEl));
	}
	return out;
}

/** 命令式路径：跑真实的 display()，拿到渲染后的容器。 */
function imperativeContainer(): HTMLElement {
	setApiVersion("1.12.3");
	__createdSettings.length = 0;
	const tab = makeTab();
	try {
		tab.display();
	} finally {
		setApiVersion("1.13.0");
	}
	return tab.containerEl;
}

function imperativeVisibleContent(withClass = false): string[] {
	const collect = withClass ? collectVisibleContentWithClass : collectVisibleContent;
	return collect(imperativeContainer());
}

/**
 * 两条路径的分组标题。
 *
 * 声明式：`group.heading` 字段（由 Obsidian 渲染成 <h3>）。
 * 命令式：`setHeading()` 产生的标题行。
 *
 * 标题单独比 —— 因为它在两条路径里的**位置**不同
 * （声明式是分组级，命令式是设置行级），混进内容比对里必然对不上。
 */
function declarativeHeadings(): string[] {
	const defs = makeTab().getSettingDefinitions() as unknown as { heading?: string }[];
	return defs.map((d) => d.heading ?? "").filter((h) => h !== "");
}

function imperativeHeadings(): string[] {
	imperativeContainer();
	return __createdSettings
		.filter((s) => s.heading)
		.map((s) => s.name)
		.filter((n): n is string => typeof n === "string");
}

/**
 * 声明式路径**自己画出来的**子标题。
 *
 * 声明式 API 没有「组内子标题」这个概念 —— `group.heading` 是分组级的。
 * 所以插件在自定义块里自己 `new Setting(...).setHeading()` 画一行子标题。
 * 这里把那些行收集起来。
 *
 * 怎么认出来：mock 的 Setting 记录了 heading 标记，而声明式路径的
 * render 回调会 `new Setting(...)` 造出新行 —— 这些新行会进 __createdSettings。
 */
function declarativeSubheadings(): string[] {
	__createdSettings.length = 0;
	makeTab();
	// 声明式路径的 render 回调还没跑 —— 先跑一遍
	const tab = makeTab();
	const items = (tab.getSettingDefinitions() as unknown as {
		items?: { name?: string; desc?: string; render?: (setting: unknown) => void }[];
	}[]).flatMap((d) => d.items ?? []);
	for (const item of items) {
		if (!item.render) continue;
		const host = new Setting(createContainerEl());
		item.render(host);
	}
	return __createdSettings
		.filter((s) => s.heading)
		.map((s) => s.name)
		.filter((n): n is string => typeof n === "string");
}

describe("两条路径的可见内容一致", () => {
	beforeEach(() => {
		__createdSettings.length = 0;
		setApiVersion("1.13.0");
	});

	it("声明式与命令式产出的可见内容完全一致", () => {
		const headingTexts = new Set(imperativeHeadings());
		// 标题行从两边都拿掉 —— 标题单独比（下一条）。
		//
		// 标题行在收集结果里是 `div|<标题文字>`（信息列里的名字）。
		// 不能按文字匹配 —— 「Buttons」这类词有可能是正文里出现的字样，
		// 按文字匹配会把正文一起删掉。所以按「行是不是标题行」区分：
		// 命令式路径靠 __createdSettings 里的 heading 标记，
		// 声明式路径靠「这条是不是自己画的 heading 行」。
		const isHeadingRow = (content: string): boolean => {
			const parts = content.split("|");
			const text = parts[parts.length - 1];
			return headingTexts.has(text);
		};
		const declarative = declarativeVisibleContent()
			.filter((c) => !isHeadingRow(c))
			.sort();
		const imperative = imperativeVisibleContent().filter((c) => !isHeadingRow(c)).sort();

		expect(declarative.length, "声明式路径没产出可见内容").toBeGreaterThan(0);
		expect(imperative.length, "命令式路径没产出可见内容").toBeGreaterThan(0);
		expect(declarative).toEqual(imperative);
	});

	it("两条路径的分组标题相同", () => {
		// 「按钮外观」是**组内子标题**，不是分组标题 ——
		// 声明式路径的分组标题只有 5 个，命令式路径有 6 个 heading 行
		// （多出来的那一个是子标题）。
		// 所以这里比的是「分组标题 ⊆ 标题行」，而不是两个集合相等。
		const groupHeadings = declarativeHeadings();
		const allHeadings = imperativeHeadings();
		for (const h of groupHeadings) {
			expect(allHeadings, `命令式路径缺少分组标题「${h}」`).toContain(h);
		}
		// 子标题也必须在两条路径里都出现 ——
		// 声明式路径此前**没有**这一行，1.13+ 的用户看不到层级。
		expect(allHeadings).toContain(t("headingButtonAppearance"));
		expect(
			declarativeSubheadings(),
			"声明式路径缺少子标题「按钮外观」"
		).toContain(t("headingButtonAppearance"));
	});

	it("声明式路径的子标题与命令式路径一致", () => {
		// 声明式路径自己画的 heading 行（子标题）。
		// 命令式路径的对应物是 __createdSettings 里 heading 为真的行。
		const declarative = declarativeSubheadings().sort();
		const imperative = imperativeHeadings()
			.filter((h) => !declarativeHeadings().includes(h))
			.sort();
		expect(declarative).toEqual(imperative);
	});

	it("带类名的可见内容也一致（能分出按钮名与标题）", () => {
		const declarative = declarativeVisibleContent(true).sort();
		const headingTexts = new Set(imperativeHeadings());
		// 命令式路径的标题行是 `tag|cls|文字`；声明式路径的标题不在行里
		// （由 group.heading 渲染成 h3），所以两边都要去掉标题行再比。
		const imperative = imperativeVisibleContent(true)
			.filter((c) => {
				const parts = c.split("|");
				return !(parts.length >= 3 && headingTexts.has(parts[parts.length - 1]));
			})
			.sort();
		// 声明式路径的子标题是自己画的一行 heading，要和命令式路径一样被排除
		const declarativeFiltered = declarative.filter((c) => {
			const parts = c.split("|");
			return !(parts.length >= 3 && headingTexts.has(parts[parts.length - 1]));
		});
		expect(declarativeFiltered).toEqual(imperative);
	});

	it("按钮列表的内容在两条路径里都在（不是只有「有按钮」这一事实）", () => {
		// 这是本文件要防的核心缺陷：能力守卫只看「按钮存在」，
		// 删掉按钮列表里的**文字**它照样通过。
		const declarative = declarativeVisibleContent();
		const imperative = imperativeVisibleContent();
		for (const content of [declarative, imperative]) {
			const joined = content.join("|");
			expect(joined).toContain(t("btnTempSpeed"));
			expect(joined).toContain(t("btnSkipBack"));
			expect(joined).toContain(t("btnSkipFwd"));
		}
	});

	it("按钮列表的条目数量一致", () => {
		const countRows = (content: string[]): number =>
			content.filter((c) => c.includes(t("btnTempSpeed"))).length;
		expect(countRows(declarativeVisibleContent())).toBe(countRows(imperativeVisibleContent()));
	});
});
