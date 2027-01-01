/**
 * Obsidian API 的最小桩模块。
 *
 * 只在测试里使用（通过 vitest.config.mts 的 alias 把 "obsidian" 指到这里）。
 * 只实现被测代码真正用到的那部分 API，行为尽量贴近真实 Obsidian。
 */
import { FakeEl } from "../helpers/setting-dom";

/** 所有被创建出来的 Setting 行 —— 测试用来断言两条渲染路径的一致性。 */
export const __createdSettings: Setting[] = [];

/** 造一个容器元素（设置页的 containerEl / render 回调的宿主）。 */
export function createContainerEl(): HTMLElement {
	return new FakeEl() as unknown as HTMLElement;
}

export class App {
	vault!: unknown;
	workspace!: unknown;
}

/**
 * setIcon 桩：把 lucide 图标名写到 data-icon 属性上，方便测试断言
 * 「这里用的是 lucide 图标而不是文本字符」。
 */
export function setIcon(parent: HTMLElement, iconId: string): void {
	parent.setAttribute("data-icon", iconId);
}

export class Plugin {
	app!: App;
	manifest!: unknown;

	constructor(app?: App) {
		if (app) this.app = app;
	}

	addCommand(): any {
		return { id: "", name: "" };
	}

	addSettingTab(): void {
		/* noop */
	}

	registerEvent(): void {
		/* noop */
	}

	async loadData(): Promise<unknown> {
		return null;
	}

	async saveData(): Promise<void> {
		/* noop */
	}
}

export class PluginSettingTab {
	containerEl: HTMLElement = undefined as unknown as HTMLElement;

	constructor(public app: App, public plugin: Plugin) {}

	display(): void {
		/* noop */
	}

	/**
	 * 声明式 settings 的取值/写入绑定。
	 *
	 * Obsidian 1.13+ 用这两个方法把声明式控件接到插件的存储上；
	 * 桩里给出默认实现，测试可以覆盖它们来验证绑定行为。
	 */
	getControlValue(_key: string): unknown {
		return undefined;
	}

	setControlValue(_key: string, _value: unknown): void | Promise<void> {
		/* noop */
	}

	/**
	 * 1.13+ 的声明式状态刷新。测试可以覆盖它来观察插件是否正确地
	 * 在状态变化后请求框架重新求值 disabled 谓词。
	 */
	refreshDomState(): void {
		/* noop */
	}

	update(): void {
		/* noop */
	}
}

export class Setting {
	/**
	 * 框架创建的两个容器。
	 *
	 * 声明式路径（Obsidian 1.13+）下 Setting 由框架创建，
	 * render 回调收到的是现成的 Setting —— 插件要往 controlEl 里挂东西，
	 * 所以桩必须提供这两个元素，否则测不出「Setting 嵌套 Setting」这类问题。
	 *
	 * 这里用 FakeEl 而不是裸对象：真实 Obsidian 里 Setting 的结构是
	 * `settingEl > (infoEl, controlEl)`，插件代码会读 `settingEl.classList`、
	 * 也会 `setting.settingEl.empty()`（连带清掉 controlEl）。
	 * 裸对象测不出这些。
	 */
	controlEl: HTMLElement = undefined as unknown as HTMLElement;
	settingEl: HTMLElement = undefined as unknown as HTMLElement;
	infoEl: HTMLElement = undefined as unknown as HTMLElement;
	/** 本行的显示名（setName 的入参）。 */
	name: string | undefined;
	/** 本行的描述（setDesc 的入参）。 */
	desc: string | undefined;
	/** 是否是分组标题（setHeading）。 */
	heading = false;
	/** 是否被禁用（setDisabled）。 */
	disabled = false;
	/** 当前值（setValue）。 */
	value: unknown = undefined;
	/** 占位符（setPlaceholder）。 */
	placeholder: string | undefined;

	constructor(el?: unknown) {
		// FakeEl 实现了插件真正用到的那部分 DOM 接口，
		// 但不是完整的 HTMLElement —— 所以在这里做一次转换，
		// 而不是让字段类型变成 FakeEl（那会让插件代码的类型检查失真）。
		const settingEl = new FakeEl();
		const infoEl = new FakeEl();
		const controlEl = new FakeEl();
		settingEl.appendChild(infoEl);
		settingEl.appendChild(controlEl);

		this.settingEl = settingEl as unknown as HTMLElement;
		this.infoEl = infoEl as unknown as HTMLElement;
		this.controlEl = controlEl as unknown as HTMLElement;

		// 挂到传入的父容器上（真实 Obsidian 的行为）。
		const parent = el as
			| { appendChild?: (c: unknown) => unknown }
			| undefined;
		if (parent && typeof parent.appendChild === "function") {
			parent.appendChild(settingEl);
		}
		// 记录下来，供「两条渲染路径的行集合一致」这类断言使用。
		__createdSettings.push(this);
	}

	setName(name?: string): this {
		// 真实 Obsidian 会把 setName 的文字画进 infoEl。
		// 桩此前直接丢掉这个名字 —— 于是「行名」对任何断言都是隐形的。
		this.name = name;
		if (name) this.infoEl.createDiv({ text: name });
		return this;
	}

	setDesc(desc?: string): this {
		this.desc = desc;
		if (desc) this.infoEl.createDiv({ text: desc });
		return this;
	}

	setHeading(): this {
		this.heading = true;
		return this;
	}

	setClass(cls?: string): this {
		if (cls) this.settingEl.addClass(cls);
		return this;
	}

	setTooltip(): this {
		return this;
	}

	addButton(): this {
		return this;
	}

	addToggle(): this {
		return this;
	}

	addText(): this {
		return this;
	}

	addTextArea(): this {
		return this;
	}

	addDropdown(): this {
		return this;
	}

	addSlider(): this {
		return this;
	}

	addExtraButton(): this {
		return this;
	}

	// ---- 以下是插件真正会调用的状态相关方法 ----
	// 桩此前没有这些方法，导致「跑真实的 display()」会直接抛
	// TypeError —— 于是命令式路径根本跑不起来，内容对等无从断言。

	setDisabled(disabled?: boolean): this {
		this.disabled = !!disabled;
		if (this.disabled) this.settingEl.addClass("is-disabled");
		return this;
	}

	setValue(value?: unknown): this {
		this.value = value;
		return this;
	}

	setPlaceholder(placeholder?: string): this {
		this.placeholder = placeholder;
		return this;
	}

	/** 真实 Obsidian 里 Setting 是从 Component 派生的，也有这两个。 */
	onClick(): this {
		return this;
	}

	then(): this {
		return this;
	}
}

/**
 * Setting 桩：记录设置值与边界，供测试断言设置页的实际行为。
 */
export class SliderComponent {
	inputEl: HTMLInputElement = undefined as unknown as HTMLInputElement;
	min = 0;
	max = 100;
	step = 1;
	value = 0;

	setLimits(min: number, max: number, step: number): this {
		this.min = min;
		this.max = max;
		this.step = step;
		return this;
	}

	setValue(value: number): this {
		this.value = value;
		return this;
	}

	getValue(): number {
		return this.value;
	}

	setDynamicTooltip(): this {
		return this;
	}

	onChange(): this {
		return this;
	}

	showTooltip(): void {
		/* noop */
	}
}

export class Notice {
	constructor(
		public message: string | DocumentFragment,
		public timeout?: number
	) {}

	setMessage(message: string | DocumentFragment): this {
		this.message = message;
		return this;
	}

	hide(): void {
		/* noop */
	}
}

export const Platform = { isDesktopApp: true, isMobileApp: false };

/**
 * 运行时特性探测桩。
 *
 * Obsidian 1.13+ 才有声明式设置 API；低于 1.13 的版本没有
 * `refreshDomState` / `update`。桩默认返回「支持 1.13」，
 * 测试需要模拟旧版时用 {@link setApiVersion} 切换。
 */
let apiVersion = "1.13.0";

export function requireApiVersion(version: string): boolean {
	const toNum = (v: string): number => {
		const parts = v.split(".").map((x) => parseInt(x, 10) || 0);
		return parts[0] * 1_000_000 + (parts[1] ?? 0) * 1_000 + (parts[2] ?? 0);
	};
	return toNum(apiVersion) >= toNum(version);
}

export function setApiVersion(version: string): void {
	apiVersion = version;
}

/**
 * getLanguage 桩：i18n.ts 用 `getLanguage()` 取当前界面语言。
 *
 * 桩默认返回 "en"；测试需要中文文案时可以调用 `setLocale()`。
 */
export function getLanguage(): string {
	return currentLocale;
}

let currentLocale = "en";

export function setLocale(loc: string): void {
	currentLocale = loc;
}

/**
 * 收集一个容器下的全部可见内容（递归）。
 *
 * 返回 `tag|文本` 的列表，忽略类名 ——
 * 类名是样式，不是用户能读到的信息。
 *
 * 这个函数是从 obsidian-jev-inbox-router / obsidian-folio 搬过来的
 * （同 fleet 的机械复用，不是重新设计）。理由也一样：
 * **断言的对象必须是「用户能感知的东西」**，而不是「某个中间结构的记录」。
 *
 * 为什么 MSE 需要它：本仓库已有的 `declarative-parity.test.ts` 守的是
 * 「能力对等」（两条路径都要有这个按钮），但它看不见
 * **往容器里 createEl 画出来的内容** —— 而按钮列表恰好就是这么画的。
 * 删掉按钮列表里的一行文字，能力守卫照样通过。
 */
export function collectVisibleContent(el: HTMLElement): string[] {
	const out: string[] = [];
	const walk = (node: FakeEl) => {
		for (const v of node.visible ?? []) {
			if (v.text) out.push(`${v.tag}|${v.text}`);
		}
		for (const child of node.children ?? []) walk(child);
	};
	walk(el as unknown as FakeEl);
	return out;
}

/**
 * 与 {@link collectVisibleContent} 相同，但额外带上类名。
 *
 * 「这条文字是按钮名还是分组标题」只有类名能区分 ——
 * 两者都是 `span`，光看 tag 分不出来。
 * 格式：`"<tag>|<cls>|<text>"`。
 */
export function collectVisibleContentWithClass(el: HTMLElement): string[] {
	const out: string[] = [];
	const walk = (node: FakeEl) => {
		for (const v of node.visible ?? []) {
			if (v.text) out.push(`${v.tag}|${v.cls}|${v.text}`);
		}
		for (const child of node.children ?? []) walk(child);
	};
	walk(el as unknown as FakeEl);
	return out;
}
