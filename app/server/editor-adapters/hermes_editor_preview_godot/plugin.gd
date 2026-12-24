@tool
extends EditorPlugin
## Her-Me Editor Preview - Godot 4.2+ editor plugin.
## Sends the editor 3D viewport to Her-Me's Studio.
## Unzip so addons/hermes_editor_preview/ exists, enable the plugin in
## Project > Project Settings > Plugins, then use the "Her-Me Preview" panel
## at the bottom of the editor.

const DEFAULT_SERVER := "http://127.0.0.1:3101"
const MAX_WIDTH := 1280

var _panel: VBoxContainer
var _url_edit: LineEdit
var _code_edit: LineEdit
var _interval_spin: SpinBox
var _toggle: Button
var _status: Label
var _timer: Timer
var _request: HTTPRequest
var _capturing := false
var _frames := 0


func _enter_tree() -> void:
	_panel = VBoxContainer.new()
	_panel.name = "HerMeEditorPreview"

	var title := Label.new()
	title.text = "Her-Me Editor preview: sends the edited 3D viewport to Her-Me's Studio"
	_panel.add_child(title)

	_url_edit = LineEdit.new()
	_url_edit.text = DEFAULT_SERVER
	_url_edit.placeholder_text = "Studio URL"
	_panel.add_child(_url_edit)

	_code_edit = LineEdit.new()
	_code_edit.placeholder_text = "Pairing code from the studio (for example ABC-DEF)"
	_panel.add_child(_code_edit)

	_interval_spin = SpinBox.new()
	_interval_spin.min_value = 0.25
	_interval_spin.max_value = 10.0
	_interval_spin.step = 0.25
	_interval_spin.value = 1.0
	_interval_spin.suffix = "seconds between frames"
	_panel.add_child(_interval_spin)

	_toggle = Button.new()
	_toggle.text = "Start preview"
	_toggle.pressed.connect(_on_toggle)
	_panel.add_child(_toggle)

	_status = Label.new()
	_status.text = "Idle"
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_panel.add_child(_status)

	add_control_to_bottom_panel(_panel, "Her-Me Preview")

	_timer = Timer.new()
	_timer.one_shot = false
	_timer.timeout.connect(_capture_and_send)
	add_child(_timer)


func _exit_tree() -> void:
	if _timer != null:
		_timer.stop()
		_timer.queue_free()
		_timer = null
	if _request != null and is_instance_valid(_request):
		_request.cancel_request()
		_request.queue_free()
		_request = null
	if _panel != null:
		remove_control_from_bottom_panel(_panel)
		_panel.queue_free()
		_panel = null


func _on_toggle() -> void:
	if _timer.is_stopped():
		if _code_edit.text.strip_edges().is_empty():
			_status.text = "Enter the pairing code from Her-Me's Studio."
			return
		_frames = 0
		_timer.wait_time = _interval_spin.value
		_timer.start()
		_toggle.text = "Stop preview"
		_status.text = "Waiting for the first frame…"
		_capture_and_send()
	else:
		_set_running(false, "Stopped.")


func _set_running(running: bool, message: String = "") -> void:
	if _timer != null and not _timer.is_stopped():
		_timer.stop()
	if _request != null and is_instance_valid(_request):
		_request.cancel_request()
		_request.queue_free()
		_request = null
	_capturing = false
	if _toggle != null:
		_toggle.text = "Stop preview" if running else "Start preview"
	if _status != null and message != "":
		_status.text = message


func _capture_and_send() -> void:
	if _capturing:
		return
	var code := _code_edit.text.strip_edges()
	if code.is_empty():
		_set_running(false, "Enter the pairing code from Her-Me's Studio.")
		return
	var image: Image = _grab_viewport()
	if image == null:
		_status.text = "Could not read the 3D viewport. Open a 3D scene in the editor."
		return
	if image.get_width() > MAX_WIDTH:
		var scaled_height: int = max(1, int(round(float(MAX_WIDTH) * float(image.get_height()) / float(image.get_width()))))
		image.resize(MAX_WIDTH, scaled_height, Image.INTERPOLATE_BILINEAR)
	var png: PackedByteArray = image.save_png_to_buffer()
	if png.is_empty():
		_status.text = "The viewport frame is empty."
		return
	_capturing = true
	_request = HTTPRequest.new()
	_request.timeout = 10.0
	add_child(_request)
	_request.request_completed.connect(_on_request_done.bind(_request))
	var url: String = _url_edit.text.strip_edges().trim_suffix("/") + "/api/editor-preview/push?code=" + code.uri_encode()
	var error: int = _request.request_raw(url, ["Content-Type: image/png"], HTTPClient.METHOD_POST, png)
	if error != OK:
		_capturing = false
		_request.queue_free()
		_request = null
		_status.text = "Could not start the upload: %s" % error_string(error)


func _result_message(result: int) -> String:
	match result:
		HTTPRequest.RESULT_CANT_CONNECT, HTTPRequest.RESULT_CANT_RESOLVE:
			return "cannot reach the studio. Is Her-Me's Studio running?"
		HTTPRequest.RESULT_CONNECTION_ERROR:
			return "the connection closed before the frame was sent."
		HTTPRequest.RESULT_TIMEOUT:
			return "the studio did not answer in time."
		HTTPRequest.RESULT_NO_RESPONSE:
			return "the studio sent no response."
		_:
			return "request failed (result %d)." % result


func _grab_viewport() -> Image:
	if not EditorInterface.has_method("get_editor_viewport_3d"):
		return null
	var viewport: SubViewport = EditorInterface.get_editor_viewport_3d(0)
	if viewport == null:
		return null
	var texture: ViewportTexture = viewport.get_texture()
	if texture == null:
		return null
	return texture.get_image()


func _on_request_done(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray, request: HTTPRequest) -> void:
	_capturing = false
	if request != null and is_instance_valid(request):
		request.queue_free()
	if _request == request:
		_request = null
	if result != HTTPRequest.RESULT_SUCCESS:
		_status.text = "Upload failed: %s" % _result_message(result)
		return
	if response_code == 200:
		_frames += 1
		_status.text = "Live: frame %d sent." % _frames
		return
	var parsed: Variant = JSON.parse_string(body.get_string_from_utf8())
	if parsed is Dictionary and parsed.has("error"):
		_status.text = "Studio refused the frame: %s" % str(parsed["error"])
	else:
		_status.text = "Studio refused the frame (HTTP %d)." % response_code
	if response_code == 404 or response_code == 410:
		_set_running(false, "Preview stopped: the pairing code is not active. Start a new preview in the studio.")
