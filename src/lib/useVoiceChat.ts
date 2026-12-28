import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, RoomViewState, VoiceSignalPayload } from '../../shared/protocol.ts';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface UseVoiceChatOptions {
  roomState: RoomViewState | null;
  sendMessage: (msg: ClientMessage) => void;
  muted: boolean;
  voiceVolume: number;
  onError?: (message: string) => void;
}

export interface VoiceChatController {
  micJoined: boolean;
  micMuted: boolean;
  speakerEnabled: boolean;
  connecting: boolean;
  isSpeaking: boolean;
  peerCount: number;
  toggleMicJoin: () => Promise<void>;
  toggleMicMute: () => void;
  toggleSpeaker: () => void;
  leaveVoice: () => void;
  handleVoiceSignal: (fromId: string, signal: VoiceSignalPayload) => Promise<void>;
  handleVoicePeerLeft: (peerId: string) => void;
}

export function useVoiceChat({
  roomState,
  sendMessage,
  muted,
  voiceVolume,
  onError,
}: UseVoiceChatOptions): VoiceChatController {
  const [micJoined, setMicJoined] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const speakingTimerRef = useRef<number | null>(null);
  const speakingStateRef = useRef(false);

  const sendMessageRef = useRef(sendMessage);
  const mutedRef = useRef(muted);
  const voiceVolumeRef = useRef(voiceVolume);
  const speakerEnabledRef = useRef(speakerEnabled);
  const micJoinedRef = useRef(micJoined);
  const selfIdRef = useRef<string | null>(roomState?.self.id ?? null);
  const onErrorRef = useRef(onError);

  sendMessageRef.current = sendMessage;
  mutedRef.current = muted;
  voiceVolumeRef.current = voiceVolume;
  speakerEnabledRef.current = speakerEnabled;
  micJoinedRef.current = micJoined;
  selfIdRef.current = roomState?.self.id ?? null;
  onErrorRef.current = onError;

  const applyVolumeToAudioEl = useCallback((audio: HTMLAudioElement) => {
    const active = speakerEnabledRef.current && !mutedRef.current;
    const vol = active ? Math.max(0, Math.min(1, voiceVolumeRef.current)) : 0;
    audio.muted = !active || vol <= 0.001;
    audio.volume = vol;
  }, []);

  // Dynamically sync speaker mute & volume slider changes to all active remote audio elements
  useEffect(() => {
    for (const audio of remoteAudiosRef.current.values()) {
      applyVolumeToAudioEl(audio);
    }
  }, [muted, voiceVolume, speakerEnabled, applyVolumeToAudioEl]);

  const closePeer = useCallback((peerId: string) => {
    const pc = peerConnectionsRef.current.get(peerId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // ignore close errors
      }
      peerConnectionsRef.current.delete(peerId);
    }
    const audio = remoteAudiosRef.current.get(peerId);
    if (audio) {
      try {
        audio.pause();
        audio.srcObject = null;
        audio.remove();
      } catch {
        // ignore cleanup errors
      }
      remoteAudiosRef.current.delete(peerId);
    }
    pendingCandidatesRef.current.delete(peerId);
  }, []);

  const stopSpeakingMonitor = useCallback(() => {
    if (speakingTimerRef.current !== null) {
      window.clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (analyserCtxRef.current) {
      try {
        void analyserCtxRef.current.close();
      } catch {
        // ignore close errors
      }
      analyserCtxRef.current = null;
    }
    if (speakingStateRef.current) {
      speakingStateRef.current = false;
      setIsSpeaking(false);
    }
  }, []);

  const leaveVoice = useCallback(() => {
    stopSpeakingMonitor();

    for (const peerId of Array.from(peerConnectionsRef.current.keys())) {
      closePeer(peerId);
    }
    for (const peerId of Array.from(remoteAudiosRef.current.keys())) {
      closePeer(peerId);
    }
    pendingCandidatesRef.current.clear();

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore stop errors
        }
      }
      localStreamRef.current = null;
    }

    if (micJoinedRef.current) {
      micJoinedRef.current = false;
      sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: false });
      sendMessageRef.current({ type: 'VOICE_LEAVE' });
    }
    setMicJoined(false);
    setMicMuted(false);
    setConnecting(false);
  }, [closePeer, stopSpeakingMonitor]);

  const flushPendingCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingCandidatesRef.current.get(peerId);
    if (!queued || queued.length === 0) return;
    pendingCandidatesRef.current.delete(peerId);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore stale ICE candidates
      }
    }
  }, []);

  const ensurePeerConnection = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = peerConnectionsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_SERVERS);
      peerConnectionsRef.current.set(peerId, pc);

      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // ignore unsupported transceiver option
        }
      }

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        sendMessageRef.current({
          type: 'VOICE_SIGNAL',
          targetId: peerId,
          signal: {
            candidate: {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
            },
          },
        });
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (!remoteStream) return;
        let audio = remoteAudiosRef.current.get(peerId);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          audio.setAttribute('playsinline', 'true');
          audio.style.display = 'none';
          document.body.appendChild(audio);
          remoteAudiosRef.current.set(peerId, audio);
        }
        if (audio.srcObject !== remoteStream) {
          audio.srcObject = remoteStream;
        }
        applyVolumeToAudioEl(audio);
        audio.play().catch(() => {
          // Browser may wait for next user gesture if autoplay blocked
        });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(peerId);
        }
      };

      return pc;
    },
    [applyVolumeToAudioEl, closePeer],
  );

  const startSpeakingMonitor = useCallback(
    (stream: MediaStream) => {
      stopSpeakingMonitor();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        analyserCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);
        let silenceTicks = 0;

        speakingTimerRef.current = window.setInterval(() => {
          if (!micJoinedRef.current) return;
          const track = localStreamRef.current?.getAudioTracks()[0];
          if (!track || !track.enabled) {
            if (speakingStateRef.current) {
              speakingStateRef.current = false;
              setIsSpeaking(false);
              sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: false });
            }
            return;
          }

          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            sum += data[i];
          }
          const avg = sum / data.length;
          const activeNow = avg > 18;

          if (activeNow) {
            silenceTicks = 0;
            if (!speakingStateRef.current) {
              speakingStateRef.current = true;
              setIsSpeaking(true);
              sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: true });
            }
          } else if (speakingStateRef.current) {
            silenceTicks += 1;
            if (silenceTicks >= 4) {
              speakingStateRef.current = false;
              setIsSpeaking(false);
              sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: false });
            }
          }
        }, 120);
      } catch {
        // Ignore speaking visualizer failures; voice audio still works
      }
    },
    [stopSpeakingMonitor],
  );

  const toggleMicJoin = useCallback(async () => {
    if (micJoinedRef.current) {
      // Already connected: tapping the mic button toggles mute/unmute instantly
      const stream = localStreamRef.current;
      if (!stream) return;
      const tracks = stream.getAudioTracks();
      const currentlyEnabled = tracks.some((t) => t.enabled);
      const nextEnabled = !currentlyEnabled;
      for (const track of tracks) {
        track.enabled = nextEnabled;
      }
      setMicMuted(!nextEnabled);
      if (!nextEnabled && speakingStateRef.current) {
        speakingStateRef.current = false;
        setIsSpeaking(false);
        sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: false });
      }
      return;
    }

    if (roomState && !roomState.self.alive && roomState.phase !== 'LOBBY') {
      onErrorRef.current?.('Eliminated spectators cannot turn on their microphone.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onErrorRef.current?.('Microphone is not supported in this browser.');
      return;
    }

    setConnecting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      localStreamRef.current = stream;
      micJoinedRef.current = true;
      setMicJoined(true);
      setMicMuted(false);
      startSpeakingMonitor(stream);
      sendMessageRef.current({ type: 'VOICE_JOIN' });
    } catch {
      onErrorRef.current?.('Microphone permission denied. Allow mic access to talk.');
    } finally {
      setConnecting(false);
    }
  }, [roomState, startSpeakingMonitor]);

  const toggleMicMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getAudioTracks();
    const currentlyEnabled = tracks.some((t) => t.enabled);
    const nextEnabled = !currentlyEnabled;
    for (const track of tracks) {
      track.enabled = nextEnabled;
    }
    setMicMuted(!nextEnabled);
    if (!nextEnabled && speakingStateRef.current) {
      speakingStateRef.current = false;
      setIsSpeaking(false);
      sendMessageRef.current({ type: 'VOICE_SPEAKING', speaking: false });
    }
  }, []);

  const toggleSpeaker = useCallback(() => {
    setSpeakerEnabled((prev) => {
      const next = !prev;
      speakerEnabledRef.current = next;
      for (const audio of remoteAudiosRef.current.values()) {
        applyVolumeToAudioEl(audio);
        if (next && !mutedRef.current) {
          audio.play().catch(() => {});
        }
      }
      return next;
    });
  }, [applyVolumeToAudioEl]);

  const handleVoiceSignal = useCallback(
    async (fromId: string, signal: VoiceSignalPayload) => {
      if (!micJoinedRef.current) return;
      if (!fromId || fromId === selfIdRef.current) return;

      const pc = ensurePeerConnection(fromId);

      try {
        if (signal.sdp) {
          const desc = new RTCSessionDescription({
            type: signal.sdp.type as RTCSdpType,
            sdp: signal.sdp.sdp,
          });
          await pc.setRemoteDescription(desc);
          await flushPendingCandidates(fromId, pc);
          if (desc.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendMessageRef.current({
              type: 'VOICE_SIGNAL',
              targetId: fromId,
              signal: {
                sdp: { type: answer.type, sdp: answer.sdp },
              },
            });
          }
        } else if (signal.candidate && signal.candidate.candidate) {
          const candInit: RTCIceCandidateInit = {
            candidate: signal.candidate.candidate,
            sdpMid: signal.candidate.sdpMid ?? undefined,
            sdpMLineIndex: signal.candidate.sdpMLineIndex ?? undefined,
          };
          if (pc.remoteDescription && pc.remoteDescription.type) {
            await pc.addIceCandidate(new RTCIceCandidate(candInit));
          } else {
            const queue = pendingCandidatesRef.current.get(fromId) ?? [];
            queue.push(candInit);
            pendingCandidatesRef.current.set(fromId, queue);
          }
        }
      } catch {
        // Ignore transient SDP/ICE negotiation errors
      }
    },
    [ensurePeerConnection, flushPendingCandidates],
  );

  const handleVoicePeerLeft = useCallback(
    (peerId: string) => {
      closePeer(peerId);
    },
    [closePeer],
  );

  // Maintain WebRTC mesh connections for all other active voice peers (glare-free: smaller id initiates offer)
  const voicePeerIdsKey = roomState?.voicePeerIds.join(',') ?? '';
  const selfId = roomState?.self.id ?? null;

  useEffect(() => {
    if (!micJoined || !selfId || !roomState) return;
    const activePeers = new Set(roomState.voicePeerIds.filter((id) => id !== selfId));

    // Drop connections to peers who left voice chat
    for (const existingPeerId of Array.from(peerConnectionsRef.current.keys())) {
      if (!activePeers.has(existingPeerId)) {
        closePeer(existingPeerId);
      }
    }

    // Create offers strictly where selfId < peerId to prevent simultaneous glare
    for (const peerId of activePeers) {
      if (peerConnectionsRef.current.has(peerId)) continue;
      if (selfId < peerId) {
        const pc = ensurePeerConnection(peerId);
        void pc
          .createOffer()
          .then(async (offer) => {
            await pc.setLocalDescription(offer);
            sendMessageRef.current({
              type: 'VOICE_SIGNAL',
              targetId: peerId,
              signal: {
                sdp: { type: offer.type, sdp: offer.sdp },
              },
            });
          })
          .catch(() => {
            closePeer(peerId);
          });
      }
    }
  }, [micJoined, selfId, voicePeerIdsKey, roomState, closePeer, ensurePeerConnection]);

  // Auto-leave voice chat when eliminated during a live match or when leaving room
  useEffect(() => {
    if (!roomState) {
      if (micJoinedRef.current) leaveVoice();
      return;
    }
    if (!roomState.self.alive && roomState.phase !== 'LOBBY' && micJoinedRef.current) {
      leaveVoice();
    }
  }, [roomState, leaveVoice]);

  useEffect(() => {
    return () => {
      leaveVoice();
    };
  }, [leaveVoice]);

  return {
    micJoined,
    micMuted,
    speakerEnabled,
    connecting,
    isSpeaking,
    peerCount: roomState?.voicePeerIds.length ?? 0,
    toggleMicJoin,
    toggleMicMute,
    toggleSpeaker,
    leaveVoice,
    handleVoiceSignal,
    handleVoicePeerLeft,
  };
}
