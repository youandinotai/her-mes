# Her-Me Editor Preview - Blender add-on
# Sends the 3D viewport to Her-Me's Studio for an Editor preview.
#
# Install: Edit > Preferences > Add-ons > drop-down menu > Install from Disk...
# (Blender 4.2 or newer), or Install... in older versions. Enable
# "Her-Me Editor Preview", then open the 3D Viewport sidebar (N) > Her-Me.
# Start a preview in Her-Me's Studio, enter the pairing code, and click
# "Start preview". Keep the 3D Viewport visible.

bl_info = {
    "name": "Her-Me Editor Preview",
    "author": "Her-Me's Studio",
    "version": (1, 0, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > Her-Me",
    "description": "Sends the 3D viewport to Her-Me's Studio for an Editor preview",
    "category": "3D View",
}

import os
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

import bpy

DEFAULT_SERVER = "http://127.0.0.1:3101"
MAX_WIDTH = 1280

_state = {"running": False, "frames": 0, "error": ""}


def _scene():
    windows = bpy.context.window_manager.windows
    window = windows[0] if windows else None
    if window is not None and window.scene is not None:
        return window.scene
    return bpy.context.scene


def _props():
    scene = _scene()
    return getattr(scene, "hermes_editor_preview", None) if scene is not None else None


def _find_view3d():
    for window in bpy.context.window_manager.windows:
        screen = window.screen
        if screen is None:
            continue
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            region = next((candidate for candidate in area.regions if candidate.type == "WINDOW"), None)
            if region is not None:
                return window, area, region
    return None, None, None


def _tag_redraw():
    for window in bpy.context.window_manager.windows:
        screen = window.screen
        if screen is None:
            continue
        for area in screen.areas:
            area.tag_redraw()


def _capture_png():
    """Renders the active 3D Viewport from its own view and returns PNG bytes."""
    window, area, region = _find_view3d()
    if area is None:
        return None
    space = area.spaces.active
    region_3d = space.region_3d
    scene = window.scene
    width = max(320, min(MAX_WIDTH, int(region.width)))
    height = max(180, int(round(width * region.height / max(1, region.width))))
    previous = {
        "camera": scene.camera,
        "format": scene.render.image_settings.file_format,
        "mode": scene.render.image_settings.color_mode,
        "x": scene.render.resolution_x,
        "y": scene.render.resolution_y,
        "percentage": scene.render.resolution_percentage,
        "filepath": scene.render.filepath,
        "transparent": scene.render.film_transparent,
        "use_ext": scene.render.use_file_extension,
    }
    handle, path = tempfile.mkstemp(prefix="hermes_preview_", suffix=".png")
    os.close(handle)
    temp_camera = None
    try:
        if region_3d.view_perspective == "CAMERA" and previous["camera"] is not None:
            scene.camera = previous["camera"]
        else:
            camera_data = bpy.data.cameras.new("HermesPreviewCamera")
            temp_camera = bpy.data.objects.new("HermesPreviewCamera", camera_data)
            scene.collection.objects.link(temp_camera)
            camera_data.sensor_width = 36.0
            camera_data.sensor_fit = "AUTO"
            camera_data.lens = max(1.0, float(space.lens))
            if region_3d.view_perspective == "ORTHO":
                camera_data.type = "ORTHO"
                camera_data.ortho_scale = 36.0 * max(0.01, float(region_3d.view_distance)) / max(1.0, float(space.lens))
            temp_camera.matrix_world = region_3d.view_matrix.inverted()
            scene.camera = temp_camera
        scene.render.resolution_x = width
        scene.render.resolution_y = height
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGB"
        scene.render.filepath = path
        scene.render.use_file_extension = False
        scene.render.film_transparent = False
        with bpy.context.temp_override(window=window, area=area, region=region):
            bpy.ops.render.opengl(write_still=True, view_context=False)
        with open(path, "rb") as file:
            return file.read()
    finally:
        scene.camera = previous["camera"]
        scene.render.image_settings.file_format = previous["format"]
        scene.render.image_settings.color_mode = previous["mode"]
        scene.render.resolution_x = previous["x"]
        scene.render.resolution_y = previous["y"]
        scene.render.resolution_percentage = previous["percentage"]
        scene.render.filepath = previous["filepath"]
        scene.render.film_transparent = previous["transparent"]
        scene.render.use_file_extension = previous["use_ext"]
        if temp_camera is not None:
            bpy.data.objects.remove(temp_camera, do_unlink=True)
        try:
            os.remove(path)
        except OSError:
            pass


def _upload(server_url, code, png):
    url = server_url.strip().rstrip("/") + "/api/editor-preview/push?code=" + urllib.parse.quote(code.strip())
    request = urllib.request.Request(
        url,
        data=png,
        method="POST",
        headers={"Content-Type": "image/png", "User-Agent": "HermesEditorPreview/1.0"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.status


def _tick():
    if not _state["running"]:
        return None
    props = _props()
    if props is None or not props.code.strip():
        _state["running"] = False
        _tag_redraw()
        return None
    started = time.monotonic()
    try:
        png = _capture_png()
        if png:
            _upload(props.server_url, props.code, png)
            _state["frames"] += 1
            _state["error"] = ""
        else:
            _state["error"] = "Open a 3D Viewport to send frames."
    except urllib.error.HTTPError as error:
        if error.code == 404 or error.code == 410:
            _state["running"] = False
            props.running = False
            _state["error"] = "The pairing code is not active. Start a new preview in the studio."
            _tag_redraw()
            return None
        _state["error"] = "The studio refused the frame (HTTP %s)." % error.code
    except Exception as error:  # keep the timer alive when the studio is closed
        _state["error"] = str(error)[:160]
    _tag_redraw()
    elapsed = time.monotonic() - started
    return max(0.05, float(props.interval) - elapsed)


class HERMES_OT_preview_start(bpy.types.Operator):
    bl_idname = "hermes.editor_preview_start"
    bl_label = "Start preview"
    bl_description = "Send this 3D Viewport to Her-Me's Studio"

    def execute(self, context):
        props = context.scene.hermes_editor_preview
        if not props.code.strip():
            self.report({"ERROR"}, "Enter the pairing code from Her-Me's Studio.")
            return {"CANCELLED"}
        _state.update(running=True, frames=0, error="")
        props.running = True
        if not bpy.app.timers.is_registered(_tick):
            bpy.app.timers.register(_tick, first_interval=0.2, persistent=True)
        return {"FINISHED"}


class HERMES_OT_preview_stop(bpy.types.Operator):
    bl_idname = "hermes.editor_preview_stop"
    bl_label = "Stop preview"
    bl_description = "Stop sending viewport frames"

    def execute(self, context):
        _state["running"] = False
        context.scene.hermes_editor_preview.running = False
        if bpy.app.timers.is_registered(_tick):
            bpy.app.timers.unregister(_tick)
        return {"FINISHED"}


class HERMES_PG_editor_preview(bpy.types.PropertyGroup):
    server_url: bpy.props.StringProperty(name="Studio URL", default=DEFAULT_SERVER)
    code: bpy.props.StringProperty(name="Pairing code", description="Code shown by Her-Me's Studio")
    interval: bpy.props.FloatProperty(name="Interval (s)", default=1.0, min=0.25, max=10.0)
    running: bpy.props.BoolProperty(name="Running", default=False, options={"SKIP_SAVE"})


class HERMES_PT_editor_preview(bpy.types.Panel):
    bl_label = "Editor preview"
    bl_idname = "HERMES_PT_editor_preview"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Her-Me"

    def draw(self, context):
        layout = self.layout
        props = context.scene.hermes_editor_preview
        column = layout.column(align=True)
        column.prop(props, "server_url")
        column.prop(props, "code")
        column.prop(props, "interval")
        row = layout.row(align=True)
        if _state["running"]:
            row.operator("hermes.editor_preview_stop", icon="PAUSE")
            column = layout.column(align=True)
            column.label(text="Live: %d frames sent" % _state["frames"], icon="CHECKMARK")
            if _state["error"]:
                column.label(text=_state["error"], icon="ERROR")
        else:
            row.operator("hermes.editor_preview_start", icon="PLAY")
            layout.label(text="Start a preview in Her-Me's Studio for a code.", icon="INFO")


CLASSES = (
    HERMES_OT_preview_start,
    HERMES_OT_preview_stop,
    HERMES_PG_editor_preview,
    HERMES_PT_editor_preview,
)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Scene.hermes_editor_preview = bpy.props.PointerProperty(type=HERMES_PG_editor_preview)


def unregister():
    _state["running"] = False
    if bpy.app.timers.is_registered(_tick):
        bpy.app.timers.unregister(_tick)
    if hasattr(bpy.types.Scene, "hermes_editor_preview"):
        del bpy.types.Scene.hermes_editor_preview
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)


if __name__ == "__main__":
    register()
