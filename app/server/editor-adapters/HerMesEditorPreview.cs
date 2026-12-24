#if UNITY_EDITOR
using System;
using UnityEditor;
using UnityEngine;
using UnityEngine.Networking;

namespace HerMes.EditorTools
{
    /// <summary>
    /// Her-Me's Studio Editor preview adapter for Unity.
    /// Copy this file into Assets/Editor/ and open Tools > Her-Me > Editor Preview.
    /// Start a preview in Her-Me's Studio, enter the pairing code, then click
    /// Start preview. The Game view camera is sent while playing; otherwise the
    /// Scene view camera is sent.
    /// </summary>
    public class HerMesEditorPreviewWindow : EditorWindow
    {
        private const string DefaultServer = "http://127.0.0.1:3101";
        private const int MaxWidth = 1280;

        private string serverUrl = DefaultServer;
        private string pairingCode = "";
        private float interval = 1f;
        private bool running;
        private int frames;
        private string status = "Idle";
        private double nextCaptureAt;
        private UnityWebRequest pending;

        [MenuItem("Tools/Her-Me/Editor Preview")]
        public static void Open()
        {
            HerMesEditorPreviewWindow window = GetWindow<HerMesEditorPreviewWindow>("Editor preview");
            window.minSize = new Vector2(340f, 220f);
            window.Show();
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("Editor preview", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(
                "Start a preview in Her-Me's Studio and enter its pairing code here. The adapter sends the Game view camera while playing, or the Scene view camera in edit mode.",
                MessageType.Info);
            serverUrl = EditorGUILayout.TextField("Studio URL", serverUrl);
            pairingCode = EditorGUILayout.TextField("Pairing code", pairingCode);
            interval = EditorGUILayout.Slider("Seconds between frames", interval, 0.25f, 10f);
            if (GUILayout.Button(running ? "Stop preview" : "Start preview"))
            {
                if (running) StopPreview("Stopped.");
                else StartPreview();
            }
            EditorGUILayout.LabelField("Status", status);
        }

        private void StartPreview()
        {
            if (string.IsNullOrWhiteSpace(pairingCode))
            {
                status = "Enter the pairing code from Her-Me's Studio.";
                return;
            }
            running = true;
            frames = 0;
            status = "Waiting for the first frame...";
            nextCaptureAt = EditorApplication.timeSinceStartup;
            EditorApplication.update -= Tick;
            EditorApplication.update += Tick;
            Repaint();
        }

        private void StopPreview(string message)
        {
            running = false;
            EditorApplication.update -= Tick;
            if (pending != null)
            {
                pending.Abort();
                pending.Dispose();
                pending = null;
            }
            status = message;
            Repaint();
        }

        private void OnDisable()
        {
            if (running) StopPreview("Stopped.");
        }

        private void Tick()
        {
            if (!running) return;
            if (pending != null)
            {
                if (pending.isDone) FinishUpload();
                return;
            }
            if (EditorApplication.timeSinceStartup < nextCaptureAt) return;
            nextCaptureAt = EditorApplication.timeSinceStartup + Math.Max(0.25f, interval);
            byte[] png = CapturePng();
            if (png == null)
            {
                status = "Could not capture a camera. Open a scene with a camera or start Play mode.";
                Repaint();
                return;
            }
            string url = serverUrl.Trim().TrimEnd('/') + "/api/editor-preview/push?code=" + UnityWebRequest.EscapeURL(pairingCode.Trim());
            UnityWebRequest request = new UnityWebRequest(url, "POST");
            request.uploadHandler = new UploadHandlerRaw(png);
            request.downloadHandler = new DownloadHandlerBuffer();
            request.SetRequestHeader("Content-Type", "image/png");
            request.timeout = 10;
            pending = request;
            request.SendWebRequest();
        }

        private void FinishUpload()
        {
            UnityWebRequest request = pending;
            pending = null;
            long code = request.responseCode;
            string body = request.downloadHandler != null ? request.downloadHandler.text : "";
            string error = request.error;
            bool ok = request.result == UnityWebRequest.Result.Success;
            request.Dispose();
            if (ok)
            {
                frames++;
                status = "Live: frame " + frames + " sent.";
                Repaint();
                return;
            }
            if (code == 404 || code == 410)
            {
                StopPreview("Preview stopped: the pairing code is not active. Start a new preview in the studio.");
                return;
            }
            status = string.IsNullOrEmpty(body) ? "Upload failed: " + error : "Upload failed: " + body;
            Repaint();
        }

        private static Camera ActiveCamera()
        {
            Camera camera = null;
            if (EditorApplication.isPlaying) camera = Camera.main;
            if (camera == null && SceneView.lastActiveSceneView != null) camera = SceneView.lastActiveSceneView.camera;
            if (camera == null) camera = Camera.main;
            return camera;
        }

        private static byte[] CapturePng()
        {
            Camera camera = ActiveCamera();
            if (camera == null) return null;
            int width = Mathf.Clamp(camera.pixelWidth > 0 ? camera.pixelWidth : 1280, 320, MaxWidth);
            float aspect = camera.aspect > 0.05f ? camera.aspect : 16f / 9f;
            int height = Mathf.Clamp(Mathf.RoundToInt(width / aspect), 180, 1280);
            RenderTexture target = RenderTexture.GetTemporary(width, height, 24, RenderTextureFormat.ARGB32);
            RenderTexture previousTarget = camera.targetTexture;
            RenderTexture previousActive = RenderTexture.active;
            Texture2D texture = null;
            try
            {
                camera.targetTexture = target;
                camera.Render();
                RenderTexture.active = target;
                texture = new Texture2D(width, height, TextureFormat.RGB24, false);
                texture.ReadPixels(new Rect(0, 0, width, height), 0, 0);
                texture.Apply();
                return texture.EncodeToPNG();
            }
            finally
            {
                camera.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
                RenderTexture.ReleaseTemporary(target);
                if (texture != null) DestroyImmediate(texture);
            }
        }
    }
}
#endif
