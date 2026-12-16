import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Bundle, ConvertResult, Lane, StudioAsset, StudioHealth, StudioJob } from '../types';
import {
  CheckIcon,
  DownloadIcon,
  LockIcon,
  RefreshIcon,
  ServerIcon,
  SparkIcon,
  UploadIcon,
} from './Icons';

type Props = {
  bundle: Bundle;
  lane: Lane;
  notify: (message: string) => void;
  onSettings: () => void;
  onImport: (bundle: Bundle) => void;
};

type JobKind = Exclude<StudioJob['kind'], 'motion_glb'>;

const JOB_LABELS: Record<JobKind, string> = {
  scene_glb: 'World → GLB',
  avatar_glb: 'Avatar → GLB',
  render_still: 'Render still',
  turntable: 'Turntable MP4',
  vrm: 'VRM (needs rig)',
};

function artifactUrl(url: string) {
  return `/api/studio/files/${url.split('/').pop()}`;
}

function sizeLabel(bytes: number) {
  if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function NodePanel({ bundle, lane, notify, onSettings, onImport }: Props) {
  const [health, setHealth] = useState<StudioHealth | null>(null);
  const [jobs, setJobs] = useState<StudioJob[]>([]);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [summary, setSummary] = useState({ total: 0, clear: 0, held: 0, quarantined: 0 });
  const [busyKind, setBusyKind] = useState<JobKind | null>(null);
  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState('1:1');
  const [generating, setGenerating] = useState(false);
  const [imageAsset, setImageAsset] = useState<StudioAsset | null>(null);
  const [uploading, setUploading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [conversion, setConversion] = useState<ConvertResult | null>(null);
  const [conversionMode, setConversionMode] = useState<'card' | 'motion'>('card');
  const [releasingJob, setReleasingJob] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => notify(err instanceof ApiError ? err.message : 'That action failed.');

  const refresh = useCallback(async () => {
    try {
      const [nextHealth, assetList] = await Promise.all([api.studioHealth(), api.assets()]);
      setHealth(nextHealth);
      setJobs(nextHealth.jobs);
      setAssets(assetList.assets);
      setSummary(assetList.summary);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not read the studio node.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const build = async (kind: JobKind) => {
    if (busyKind) return;
    setBusyKind(kind);
    try {
      const options: Record<string, unknown> =
        kind === 'avatar_glb'
          ? {
              avatar: {
                name: `${bundle.world.title} avatar`,
                bodyColor: lane === 'nsfw' ? '#ff5470' : '#57c5b6',
                accentColor: '#ffe3a3',
              },
            }
          : kind === 'render_still'
            ? { size: 1024 }
            : kind === 'turntable'
              ? { frames: 60, size: 900 }
              : {};
      await api.studioCreateJob(bundle.world.id, kind, options);
      notify(`${JOB_LABELS[kind]} queued on the studio node.`);
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusyKind(null);
    }
  };

  const buildMannequin = async (lod: 0 | 1 | 2) => {
    if (busyKind) return;
    setBusyKind('avatar_glb');
    try {
      await api.studioCreateJob(bundle.world.id, 'avatar_glb', {
        avatar: { name: `${bundle.world.title} mannequin LOD${lod}`, preset: 'mannequin', lod },
      });
      notify(`ANTIGRAVITY mannequin LOD${lod} copied to the node.`);
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusyKind(null);
    }
  };

  const renderMannequin = async () => {
    if (busyKind) return;
    setBusyKind('render_still');
    try {
      await api.studioCreateJob(bundle.world.id, 'render_still', { preset: 'mannequin' });
      notify('Mannequin proof render queued. It needs Blender on the node.');
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusyKind(null);
    }
  };

  const generate = async (event: FormEvent) => {
    event.preventDefault();
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setImageAsset(null);
    try {
      const result = await api.generateImage(bundle.world.id, prompt.trim(), aspect);
      setImageAsset(result.asset);
      notify(
        result.asset.status === 'clear'
          ? 'Image cleared by the judge.'
          : result.asset.status === 'quarantined'
            ? 'Image flagged and locked for review. It is not shown.'
            : 'Image held for review. It is not shown.',
      );
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setGenerating(false);
    }
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      let body: { bundle?: unknown; text?: string; title?: string };
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        body = { bundle: parsed.bundle || parsed };
      } else {
        body = { text, title: file.name.replace(/\.[^.]+$/, '') };
      }
      const result = await api.importWorld(body);
      onImport(result.bundle);
      notify('World imported.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That file could not be imported.');
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploading) return;
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(',')[1] || '';
      const result = await api.uploadAsset({ name: file.name, mime: file.type, dataBase64: base64 });
      notify(
        result.asset.status === 'clear'
          ? `${file.name} stored and clear.`
          : `${file.name} is ${result.asset.status} for review. It is not shown.`,
      );
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setUploading(false);
    }
  };

  const convertAny = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || converting) return;
    if (file.size > 36 * 1024 * 1024) {
      notify('That file exceeds the 48 MiB base64 request limit (about 36 MiB of raw file data).');
      return;
    }
    if (conversionMode === 'motion' && !file.name.toLowerCase().endsWith('.mp4')) {
      notify('Motion conversion requires an MP4 file.');
      return;
    }
    setConverting(true);
    try {
      const dataBase64 = await readBase64(file);
      const result = await api.convertFile({
        name: file.name,
        mime: file.type || (conversionMode === 'motion' ? 'video/mp4' : ''),
        dataBase64,
        title: file.name.replace(/\.[^.]+$/, ''),
        mode: conversionMode,
        ...(conversionMode === 'motion' ? { chunkFrames: 128 as const, device: 'cuda' as const } : {}),
      });
      if ('job' in result) {
        setConversion(null);
        notify('Motion job queued. Outputs stay pending until you explicitly release them.');
      } else {
        setConversion(result);
        notify(`Converted ${file.name} to ${result.outputs.length} files.`);
      }
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      setConverting(false);
    }
  };

  const releaseMotion = async (id: string) => {
    if (releasingJob) return;
    setReleasingJob(id);
    try {
      const result = await api.releaseMotionJob(id);
      setJobs((current) => current.map((job) => (job.id === id ? result.job : job)));
      notify('Motion artifacts explicitly released for download.');
    } catch (err) {
      fail(err);
    } finally {
      setReleasingJob(null);
    }
  };

  const openConverted = async () => {
    if (!conversion?.world) return;
    try {
      const result = await api.importWorld({ bundle: conversion.world });
      onImport(result.bundle);
      notify('Converted world opened.');
    } catch (err) {
      fail(err);
    }
  };

  const node = health?.node;
  const judges = health?.settings.candidates || [];

  return (
    <div className="page-scroll">
      <section className="panel game-head">
        <div>
          <p className="eyebrow">Studio node · local compute</p>
          <h1>Files, not promises</h1>
          <p className="world-logline">
            Python converts text, images, video frames, JSON and GLB into world files, lore cards and models.
            Blender renders stills and turntables on this machine. Every image goes past a cheap judge, then
            a stronger one, before anyone can open it.
          </p>
        </div>
        <div className="game-head-actions">
          <span className={`chip ${node?.up ? 'on' : ''}`}>
            <i className={`dot ${node?.up ? 'live' : ''}`} /> {node?.up ? 'Node online' : 'Node offline'}
          </span>
          <button className="btn ghost" type="button" onClick={() => void refresh()}>
            <RefreshIcon /> Refresh
          </button>
          <button className="btn ghost" type="button" onClick={onSettings}>
            Judges and keys
          </button>
        </div>
      </section>

      <div className="node-grid">
        <article className="panel node-card">
          <p className="eyebrow">
            <ServerIcon size={13} /> Studio node
          </p>
          <strong>{node?.up ? `Online · v${node.version}` : 'Offline'}</strong>
          <span>{node?.url || health?.node.url || 'http://127.0.0.1:4310'}</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">Blender</p>
          <strong>{node?.blender?.found ? 'Ready' : 'Not found'}</strong>
          <span>{node?.blender?.found ? node.blender.version : 'Set BLENDER_PATH to blender.exe'}</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">Ollama</p>
          <strong>{node?.ollama?.reachable ? `${node.ollama.models.length} models` : 'Not reachable'}</strong>
          <span>{node?.ollama?.url || 'http://127.0.0.1:11434'}</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">GPU</p>
          <strong>{node?.gpu && node.gpu.length ? node.gpu[0].split(',')[0] : 'None detected'}</strong>
          <span>{node?.gpu && node.gpu.length ? node.gpu.join(' · ') : 'CPU only'}</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">GLB writer</p>
          <strong>In-house</strong>
          <span>glTF 2.0 binary, no cloud service</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">Mannequin</p>
          <strong>{node?.mannequin?.ready ? `${node.mannequin.lods} LODs` : 'Not ready'}</strong>
          <span>ANTIGRAVITY pipeline · CC0</span>
        </article>
        <article className="panel node-card">
          <p className="eyebrow">Judged assets</p>
          <strong>{summary.clear} clear</strong>
          <span>
            {summary.held} held · {summary.quarantined} locked · {summary.total} total
          </span>
        </article>
      </div>

      {node && !node.up && (
        <section className="panel node-down">
          <p className="eyebrow">Start the node</p>
          <p>
            Run this on the studio machine, then press Refresh. Install Blender and Ollama on the same
            machine to unlock renders and the two cloud models.
          </p>
          <code>python studio_node/server.py</code>
          {node.error && <span className="test-line">{node.error}</span>}
        </section>
      )}

      <div className="node-split">
        <section className="panel book-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">Convert</p>
              <h2>World and avatar files</h2>
            </div>
            <span className="hint">Python · Blender</span>
          </header>

          <div className="node-actions">
            {(Object.keys(JOB_LABELS) as JobKind[]).map((kind) => (
              <button
                key={kind}
                className="btn ghost"
                type="button"
                onClick={() => void build(kind)}
                disabled={Boolean(busyKind)}
              >
                <SparkIcon size={14} /> {busyKind === kind ? 'Queuing…' : JOB_LABELS[kind]}
              </button>
            ))}
          </div>

          <div className="mannequin-row">
            <p className="eyebrow">ANTIGRAVITY mannequin · {node?.mannequin?.lods ?? 0} LODs</p>
            <div className="node-actions">
              {([0, 1, 2] as const).map((lod) => (
                <button
                  key={lod}
                  className="btn ghost"
                  type="button"
                  onClick={() => void buildMannequin(lod)}
                  disabled={Boolean(busyKind)}
                >
                  <SparkIcon size={14} /> LOD{lod} GLB
                </button>
              ))}
              <button
                className="btn ghost"
                type="button"
                onClick={() => void renderMannequin()}
                disabled={Boolean(busyKind)}
              >
                <SparkIcon size={14} /> Proof render
              </button>
            </div>
            <p className="settings-fine">
              {node?.mannequin?.ready
                ? `${(node.mannequin.triangles || []).join(' / ')} triangles · CC0 · VRM humanoid bones · blink, happy, aa`
                : 'Mannequin assets are missing or do not pass the gate.'}
            </p>
          </div>

          <div className="upload-row import-row">
            <label className="field short">
              <span>Conversion mode</span>
              <select value={conversionMode} onChange={(event) => setConversionMode(event.target.value as 'card' | 'motion')}>
                <option value="card">Card / world</option>
                <option value="motion">MP4 motion</option>
              </select>
            </label>
            <label className={`btn ghost ${converting ? 'disabled' : ''}`}>
              <SparkIcon /> {converting ? 'Converting…' : conversionMode === 'motion' ? 'Queue MP4 motion' : 'Convert any file'}
              <input
                type="file"
                accept={conversionMode === 'motion' ? '.mp4,video/mp4' : '.txt,.md,.markdown,.json,.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.mkv,.glb,text/*,image/*,video/*,model/gltf-binary,application/json'}
                onChange={convertAny}
                disabled={converting}
                hidden
              />
            </label>
            <span>
              {conversionMode === 'motion'
                ? 'Local CUDA conversion · fixed 128-frame chunks · dino_batch_size=1. Outputs are separate Bear-rigged chunks, not human-retargeted or seamlessly stitched. No visual-quality claim. Release is explicit.'
                : 'Text, Markdown, JSON, image, video frame or GLB. Outputs: world JSON, lore-card SVG, card GLB, book GLB and a Markdown brief. Images pass the judge first.'}
            </span>
          </div>

          {conversion && (
            <div className="convert-result">
              <div className="job-head">
                <code>{conversion.input.kind} → {conversion.outputs.length} files</code>
                <span className="job-time">{sizeLabel(conversion.input.bytes)}</span>
              </div>
              <div className="job-artifacts">
                {conversion.outputs.map((output) => (
                  <a
                    className="artifact"
                    key={output.name}
                    href={`/api/studio/files/${output.name}`}
                    download={output.name}
                  >
                    <DownloadIcon size={14} /> {output.name} · {sizeLabel(output.bytes)}
                  </a>
                ))}
              </div>
              {conversion.notes.map((note) => (
                <p className="settings-fine" key={note}>
                  {note}
                </p>
              ))}
              {conversion.world && (
                <button className="btn ghost small" type="button" onClick={() => void openConverted()}>
                  Open as a world
                </button>
              )}
            </div>
          )}

          <div className="upload-row import-row">
            <label className="btn ghost">
              <UploadIcon /> Import a world
              <input type="file" accept=".json,.md,.txt,application/json,text/plain" onChange={importFile} hidden />
            </label>
            <span>JSON opens as a full world. Markdown or text becomes lore entries in a new world.</span>
          </div>

          <p className="settings-fine">
            GLB files build without Blender. Renders, turntables and VRM need Blender on the studio node. VRM
            also needs a rigged armature and the VRM addon.
          </p>

          <div className="job-list">
            {jobs.length === 0 && <p className="empty-note">No jobs yet. Build a file above.</p>}
            {jobs.map((job) => (
              <article className="job" key={job.id}>
                <div className="job-head">
                  <code>{job.kind.replace(/_/g, ' ')}</code>
                  <span
                    className={`status-pill ${
                      job.status === 'done' ? 'done' : job.status === 'failed' ? 'failed' : 'active'
                    }`}
                  >
                    {job.status}
                  </span>
                  <span className="job-time">{new Date(job.createdAt).toLocaleTimeString()}</span>
                </div>
                {job.error && <p className="job-error">{job.error}</p>}
                {(job.status === 'queued' || job.status === 'running' || job.kind === 'motion_glb') && (
                  <div>
                    <progress max={100} value={job.progress} aria-label={`${job.kind} progress`} />
                    <p className="settings-fine">
                      {job.progress}%{job.motion ? ` · ${job.motion.processedFrames}/${job.motion.decodedFrames} frames · ${job.motion.chunks} Bear chunks · not stitched` : ''}
                    </p>
                  </div>
                )}
                {job.kind === 'motion_glb' && job.status === 'done' && job.artifacts.some((artifact) => artifact.pending) && (
                  <button className="btn primary small" type="button" onClick={() => void releaseMotion(job.id)} disabled={releasingJob === job.id}>
                    {releasingJob === job.id ? 'Releasing…' : 'Explicitly release motion artifacts'}
                  </button>
                )}
                {job.artifacts.length > 0 && (
                  <div className="job-artifacts">
                    {job.artifacts.map((artifact) => (
                      job.kind === 'motion_glb' && artifact.pending ? (
                        <span className="artifact" key={artifact.name}>
                          <LockIcon size={14} /> {artifact.name} · pending · {sizeLabel(artifact.bytes)}
                        </span>
                      ) : (
                        <a
                          className="artifact"
                          key={artifact.name}
                          href={artifactUrl(artifact.url)}
                          download={artifact.name}
                        >
                          <DownloadIcon size={14} /> {artifact.name} · {sizeLabel(artifact.bytes)}
                        </a>
                      )
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="panel book-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">Image studio</p>
              <h2>Local image studio</h2>
            </div>
            <span className="hint">judged twice</span>
          </header>

          <form className="gen-form" onSubmit={generate}>
            <label className="field">
              <span>Prompt</span>
              <textarea
                rows={3}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="A plainly adult 28-year-old ..."
              />
            </label>
            <div className="row">
              <label className="field short">
                <span>Ratio</span>
                <select value={aspect} onChange={(event) => setAspect(event.target.value)}>
                  {['1:1', '3:4', '4:3', '9:16', '16:9'].map((ratio) => (
                    <option key={ratio} value={ratio}>
                      {ratio}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn primary" type="submit" disabled={generating || !prompt.trim()}>
                {generating ? 'Generating and judging…' : 'Generate image'}
              </button>
            </div>
          </form>

          <div className="judge-line">
            <LockIcon size={14} />
            <span>
              Primary judge: {judges.find((j) => j.id === health?.settings.judgePrimaryId)?.label || 'not set'} ·
              Mediator: {judges.find((j) => j.id === health?.settings.judgeMediatorId)?.label || 'not set'}
            </span>
          </div>

          {imageAsset && (
            <div className={`result-card ${imageAsset.status}`}>
              {imageAsset.status === 'clear' && imageAsset.viewUrl ? (
                <img className="image-preview" src={imageAsset.viewUrl} alt={imageAsset.name} />
              ) : (
                <div className="locked-preview">
                  <LockIcon size={20} />
                  <strong>{imageAsset.status === 'quarantined' ? 'Locked for review' : 'Held for review'}</strong>
                  <span>This image is not shown. The record is stored.</span>
                </div>
              )}
              <p className="verdict-text">{imageAsset.verdict.reason}</p>
              {imageAsset.viewUrl && (
                <a className="btn ghost small" href={imageAsset.downloadUrl || imageAsset.viewUrl}>
                  <DownloadIcon /> Download
                </a>
              )}
            </div>
          )}

          <div className="upload-row">
            <label className={`btn ghost ${uploading ? 'disabled' : ''}`}>
              <UploadIcon /> {uploading ? 'Uploading…' : 'Convert a file'}
              <input type="file" onChange={upload} disabled={uploading} hidden />
            </label>
            <span>
              Images are judged before they can be opened. Other files are stored for download.
            </span>
          </div>

          <p className="settings-fine">
            Configure a local image endpoint in Settings. Adult-lane prompts, images, and judging stay on
            loopback services; a missing local service fails closed. Any optional key stays on this server.
          </p>
        </section>
      </div>

      <section className="panel book-panel">
        <header className="panel-head">
          <div>
            <p className="eyebrow">Files</p>
            <h2>{assets.length} judged assets</h2>
          </div>
          <span className="hint">{health?.settings.retentionDays || 365}-day evidence retention</span>
        </header>

        {error && <p className="form-error asset-error">{error}</p>}

        <div className="asset-grid">
          {assets.length === 0 && <p className="empty-note">No files yet. Generate an image or upload one.</p>}
          {assets.map((asset) => (
            <article className="asset-card" key={asset.id}>
              {asset.viewUrl && asset.mime.startsWith('image/') ? (
                <img className="asset-thumb" src={asset.viewUrl} alt={asset.name} loading="lazy" />
              ) : (
                <div className="asset-thumb placeholder">
                  <LockIcon size={18} />
                </div>
              )}
              <div className="asset-body">
                <strong className="asset-name">{asset.name}</strong>
                <span className="asset-meta">
                  {asset.source} · {new Date(asset.createdAt).toLocaleString()} · {sizeLabel(asset.bytes)}
                </span>
                <span className={`verdict ${asset.status}`}>
                  {asset.status === 'clear' ? <CheckIcon size={12} /> : <LockIcon size={12} />}
                  {asset.status}
                </span>
                <span className="asset-reason">{asset.verdict.reason}</span>
                {asset.downloadUrl && (
                  <a className="btn ghost small" href={asset.downloadUrl}>
                    <DownloadIcon /> Download
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
