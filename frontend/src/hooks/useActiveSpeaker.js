import { useEffect, useRef, useState } from "react";

/**
 * Finds the active speaker with the Web Audio API: one AnalyserNode per
 * participant's audio track, sampled a few times a second. Returns the id of
 * the loudest participant above a threshold, with a short hold so the
 * highlight doesn't flicker between people.
 *
 * sources: [{ id, track: MediaStreamTrack | null, enabled: boolean }]
 */

const SAMPLE_MS = 150;
const THRESHOLD = 0.015; // RMS of the time-domain signal (0..1)
const SWITCH_TICKS = 2; // a new speaker must be loudest this many samples in a row
const SILENCE_HOLD_MS = 1200; // keep highlighting briefly after someone stops

export default function useActiveSpeaker(sources) {
  const [activeId, setActiveId] = useState(null);
  const ctxRef = useRef(null);
  const nodesRef = useRef(new Map()); // id -> { trackId, source, analyser, data }
  const stateRef = useRef({ active: null, candidate: null, ticks: 0, lastHeard: 0 });

  // Attach / detach analysers as tracks come and go.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const wanted = new Map();
    sources.forEach(({ id, track, enabled }) => {
      if (id && track && enabled && track.readyState === "live") wanted.set(id, track);
    });

    if (!ctxRef.current && wanted.size) {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const nodes = nodesRef.current;
    for (const [id, node] of nodes) {
      if (wanted.get(id)?.id !== node.trackId) {
        node.source.disconnect();
        nodes.delete(id);
      }
    }
    for (const [id, track] of wanted) {
      if (nodes.has(id)) continue;
      try {
        const source = ctx.createMediaStreamSource(new MediaStream([track]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser); // analysis only; not routed to the speakers
        nodes.set(id, { trackId: track.id, source, analyser, data: new Float32Array(analyser.fftSize) });
      } catch (err) {
        console.warn("Active speaker: could not analyse track", err);
      }
    }
  }, [sources]);

  // Sample levels.
  useEffect(() => {
    const timer = setInterval(() => {
      let loudestId = null;
      let loudest = THRESHOLD;
      for (const [id, node] of nodesRef.current) {
        node.analyser.getFloatTimeDomainData(node.data);
        let sum = 0;
        for (let i = 0; i < node.data.length; i += 1) sum += node.data[i] * node.data[i];
        const rms = Math.sqrt(sum / node.data.length);
        if (rms > loudest) {
          loudest = rms;
          loudestId = id;
        }
      }

      const st = stateRef.current;
      const now = Date.now();
      let next = st.active;
      if (loudestId) {
        if (loudestId === st.active) {
          st.candidate = null;
          st.ticks = 0;
          st.lastHeard = now;
        } else {
          st.ticks = loudestId === st.candidate ? st.ticks + 1 : 1;
          st.candidate = loudestId;
          if (!st.active || st.ticks >= SWITCH_TICKS) {
            next = loudestId;
            st.candidate = null;
            st.ticks = 0;
            st.lastHeard = now;
          }
        }
      } else if (st.active && now - st.lastHeard > SILENCE_HOLD_MS) {
        next = null;
      }

      if (next !== st.active) {
        st.active = next;
        setActiveId(next);
      }
    }, SAMPLE_MS);
    return () => clearInterval(timer);
  }, []);

  // Close the audio graph on unmount.
  useEffect(
    () => () => {
      nodesRef.current.forEach((n) => n.source.disconnect());
      nodesRef.current.clear();
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
    },
    []
  );

  return activeId;
}
