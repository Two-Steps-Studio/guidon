@tool
extends RefCounted
## The Guidon website's design tokens (src/app/globals.css), light and dark -
## the same values the web board uses, so the panel looks like the site.
## Which set is used follows the editor theme's brightness.

const LIGHT := {
	"background": "#ffffff", "column": "#f8fafc", "card": "#ffffff", "card_hover": "#f8fafc",
	"border": "#e2e8f0", "border_hover": "#cbd5e1", "muted": "#f1f5f9",
	"text": "#0f172a", "text_muted": "#64748b",
	"primary": "#1d4fd8", "primary_hover": "#1640b0", "primary_fg": "#ffffff",
	"danger": "#dc2626", "danger_bg": "#fef2f2",
	"info": "#2563eb", "warning": "#d97706", "success": "#059669",
	"priority_low": "#64748b", "priority_medium": "#2563eb", "priority_high": "#d97706", "priority_critical": "#dc2626",
	"popover": "#ffffff", "accent": "#f1f5f9",
}
const DARK := {
	"background": "#0b0d10", "column": "#101317", "card": "#101317", "card_hover": "#16191f",
	"border": "#23272f", "border_hover": "#2f343e", "muted": "#16191f",
	"text": "#e8eaed", "text_muted": "#8b93a1",
	"primary": "#4d8dff", "primary_hover": "#6ea3ff", "primary_fg": "#05142e",
	"danger": "#f87171", "danger_bg": "#2a1215",
	"info": "#60a5fa", "warning": "#fbbf24", "success": "#34d399",
	"priority_low": "#8b93a1", "priority_medium": "#60a5fa", "priority_high": "#fbbf24", "priority_critical": "#f87171",
	"popover": "#14171c", "accent": "#1c1f26",
}
const CHEVRON_SVG := '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="%s" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>'
const CHECK_SVG := '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="%s" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>'

var tokens: Dictionary
var dark: bool


func _init(is_dark: bool) -> void:
	dark = is_dark
	tokens = DARK if dark else LIGHT


## Dark unless the editor theme is light. Outside the editor (tests), dark.
static func for_editor() -> RefCounted:
	var dark := true
	if Engine.is_editor_hint():
		var base = EditorInterface.get_editor_settings().get_setting("interface/theme/base_color")
		if base is Color:
			dark = base.get_luminance() < 0.5
	return load("res://addons/guidon/palette.gd").new(dark)


func c(name: String) -> Color:
	return Color(tokens[name])


## Column dot colors - BOARD_COLUMNS' accentClass in src/lib/work/task-board.ts.
## A project's own colour (hex from the API) wins; unknown statuses are grey.
func status(status: String, hex: String = "") -> Color:
	if hex != "" and Color.html_is_valid(hex):
		return Color.html(hex)
	match status:
		"todo", "ai_working": return c("info")
		"in_progress": return c("warning")
		"review": return c("primary")
		"done": return c("success")
		_: return c("text_muted")


## A project's own colour (hex from the API) wins, then the built-in token, else grey.
func priority(priority: String, hex: String = "") -> Color:
	if hex != "" and Color.html_is_valid(hex):
		return Color.html(hex)
	return c("priority_" + priority) if tokens.has("priority_" + priority) else c("text_muted")


func box(fill: String, border: String = "border", radius: int = 8, padding: int = 12) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = c(fill)
	style.border_color = c(border) if border != "" else c(fill)
	style.set_border_width_all(1 if border != "" else 0)
	style.set_corner_radius_all(radius)
	style.set_content_margin_all(padding)
	style.anti_aliasing = true
	return style


## The site's Button variants: "primary" (solid brand blue), "outline", "destructive", "ghost".
func style_button(button: Button, variant: String = "outline") -> void:
	var normal: StyleBoxFlat
	var hover: StyleBoxFlat
	var font := c("text")
	match variant:
		"primary":
			normal = box("primary", "", 6, 6)
			hover = box("primary_hover", "", 6, 6)
			font = c("primary_fg")
		"destructive":
			normal = box("background", "border", 6, 6)
			hover = box("danger_bg", "danger", 6, 6)
			font = c("danger")
		"ghost":
			normal = box("background", "", 6, 4)
			normal.bg_color = Color(0, 0, 0, 0)
			hover = box("muted", "", 6, 4)
			font = c("text_muted")
		_:
			normal = box("background", "border", 6, 6)
			hover = box("muted", "border_hover", 6, 6)
	normal.content_margin_left = 10
	normal.content_margin_right = 10
	hover.content_margin_left = 10
	hover.content_margin_right = 10
	button.add_theme_stylebox_override("normal", normal)
	button.add_theme_stylebox_override("hover", hover)
	button.add_theme_stylebox_override("pressed", hover)
	button.add_theme_stylebox_override("focus", StyleBoxEmpty.new())
	for state in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color"]:
		button.add_theme_color_override(state, font)


## The website's dither pattern (scripts/plugin-dither.mjs), one pixel per cell:
## laid over the background colour and scaled 3x (the site's pixel size) once
## here, so the panel draws an opaque texture 1:1 from the top-left (blending
## the transparent one every frame came out white on the Compatibility renderer).
var _dither: ImageTexture


func dither() -> Texture2D:
	if _dither == null:
		var pattern: Image = load("res://addons/guidon/dither-%s.png" % ("dark" if dark else "light")).get_image()
		pattern.convert(Image.FORMAT_RGBA8)
		var image := Image.create(pattern.get_width(), pattern.get_height(), false, Image.FORMAT_RGBA8)
		image.fill(c("background"))
		image.blend_rect(pattern, Rect2i(Vector2i.ZERO, pattern.get_size()), Vector2i.ZERO)
		image.resize(image.get_width() * 3, image.get_height() * 3, Image.INTERPOLATE_NEAREST)
		_dither = ImageTexture.create_from_image(image)
	return _dither


func _icon(svg: String, color: String) -> ImageTexture:
	var image := Image.new()
	image.load_svg_from_string(svg % ("#" + c(color).to_html(false)), EditorInterface.get_editor_scale() if Engine.is_editor_hint() else 1.0)
	return ImageTexture.create_from_image(image)


## The website's Select (src/components/ui/select.tsx): a bordered trigger with a
## chevron, and a popover list with the current option checked.
func style_dropdown(picker: OptionButton) -> void:
	var normal := box("background", "border", 8, 6)
	var hover := box("accent", "border_hover", 8, 6)
	for style in [normal, hover]:
		style.content_margin_left = 10
		style.content_margin_right = 10
	picker.custom_minimum_size.y = 32
	picker.add_theme_stylebox_override("normal", normal)
	picker.add_theme_stylebox_override("hover", hover)
	picker.add_theme_stylebox_override("pressed", hover)
	var focus := box("background", "primary", 8, 6)
	focus.draw_center = false  # drawn over the normal box: just the ring
	picker.add_theme_stylebox_override("focus", focus)
	for state in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color"]:
		picker.add_theme_color_override(state, c("text"))
	picker.add_theme_icon_override("arrow", _icon(CHEVRON_SVG, "text_muted"))
	picker.add_theme_constant_override("arrow_margin", 8)

	var popup := picker.get_popup()
	var panel := box("popover", "border", 8, 4)
	panel.shadow_color = Color(0, 0, 0, 0.45 if dark else 0.12)
	panel.shadow_size = 12
	panel.shadow_offset = Vector2(0, 4)
	popup.add_theme_stylebox_override("panel", panel)
	var item_hover := box("accent", "", 4, 6)
	item_hover.content_margin_left = 8
	popup.add_theme_stylebox_override("hover", item_hover)
	popup.add_theme_color_override("font_color", c("text"))
	popup.add_theme_color_override("font_hover_color", c("text"))
	popup.add_theme_constant_override("v_separation", 10)
	popup.add_theme_constant_override("item_start_padding", 8)
	popup.add_theme_constant_override("item_end_padding", 12)
	popup.add_theme_icon_override("radio_checked", _icon(CHECK_SVG, "text"))
	popup.add_theme_icon_override("radio_unchecked", ImageTexture.create_from_image(Image.create(16, 16, false, Image.FORMAT_RGBA8)))


func style_input(control: Control) -> void:
	var normal := box("background", "border", 6, 6)
	var focus := box("background", "primary", 6, 6)
	control.add_theme_stylebox_override("normal", normal)
	control.add_theme_stylebox_override("focus", focus)
	control.add_theme_stylebox_override("read_only", normal)
	control.add_theme_color_override("font_color", c("text"))
	control.add_theme_color_override("font_placeholder_color", c("text_muted"))


func label(text: String, color: String = "text", size: int = 0) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_color_override("font_color", c(color))
	if size > 0:
		l.add_theme_font_size_override("font_size", size)
	return l


## Small filled circle (the site's status/priority dots).
func dot(color: Color, diameter: int = 8) -> Panel:
	var d := Panel.new()
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.set_corner_radius_all(diameter)
	d.add_theme_stylebox_override("panel", style)
	d.custom_minimum_size = Vector2(diameter, diameter)
	d.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	d.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return d


## Rounded "pill" - the column count badge and tag chips.
func pill(text: String) -> PanelContainer:
	var p := PanelContainer.new()
	var style := box("muted", "border", 4, 2)
	style.content_margin_left = 6
	style.content_margin_right = 6
	p.add_theme_stylebox_override("panel", style)
	p.add_child(label(text, "text_muted", 11))
	p.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return p
