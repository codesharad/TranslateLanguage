"""Azure neural TTS with pull audio stream — first byte typically 150–300 ms."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import azure.cognitiveservices.speech as speechsdk

import structlog

from app.config import Settings
from app.languages import voice_for
from app.pipeline.base import StreamingTts

log = structlog.get_logger("azure-tts")


class AzureStreamingTts(StreamingTts):
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._speech_config = speechsdk.SpeechConfig(
            subscription=settings.azure_speech_key,
            region=settings.azure_speech_region,
        )
        self._speech_config.set_speech_synthesis_output_format(
            speechsdk.SpeechSynthesisOutputFormat.Raw16Khz16BitMonoPcm
        )
        # One synthesizer per call leg, reused for every sentence. Its connection to Azure stays
        # open, so the first audio arrives in ~170 ms instead of 0.5-1.8 s for a fresh one.
        # (Connection.open() crashes this SDK build, so the connection is opened by a first,
        # tiny synthesis instead.)
        self._synth: speechsdk.SpeechSynthesizer | None = None
        self._synth_voice = ""
        self._busy = False

    def _new_synth(self, voice: str) -> speechsdk.SpeechSynthesizer:
        self._speech_config.speech_synthesis_voice_name = voice
        return speechsdk.SpeechSynthesizer(speech_config=self._speech_config, audio_config=None)

    async def prewarm(self, language: str) -> None:
        """Open the Azure connection before the first sentence is spoken."""
        voice = voice_for(language)
        if self._synth is not None or self._busy:
            return
        self._busy = True
        try:
            synth = self._new_synth(voice)
            await asyncio.to_thread(lambda: synth.speak_text_async("।").get())
            self._synth, self._synth_voice = synth, voice
        except Exception as exc:  # noqa: BLE001
            log.warning("tts.prewarm_failed", error=str(exc))
        finally:
            self._busy = False

    async def stream_pcm(
        self, text: str, language: str, voice: str | None
    ) -> AsyncIterator[bytes]:
        if not text.strip():
            return
        voice_name = voice_for(language)
        # Stream through the synthesizing event. A pull stream's read() never returns 0
        # after the last chunk, so the old loop hung after the first sentence.
        # Reuse the open connection when it is free and the voice matches. A cancelled sentence
        # (barge-in) may still be finishing on it, so a second request gets its own synthesizer.
        reuse = self._synth is not None and not self._busy and self._synth_voice == voice_name
        if reuse:
            synth = self._synth
        else:
            synth = self._new_synth(voice_name)
        self._busy = reuse or self._busy
        loop = asyncio.get_running_loop()
        chunks: asyncio.Queue[bytes | None] = asyncio.Queue()
        frame = self._settings.frame_bytes

        def on_chunk(evt: speechsdk.SpeechSynthesisEventArgs) -> None:
            data = evt.result.audio_data
            if data:
                loop.call_soon_threadsafe(chunks.put_nowait, bytes(data))

        def on_done(_evt: speechsdk.SpeechSynthesisEventArgs) -> None:
            loop.call_soon_threadsafe(chunks.put_nowait, None)

        synth.synthesizing.connect(on_chunk)
        synth.synthesis_completed.connect(on_done)
        synth.synthesis_canceled.connect(on_done)
        future = synth.speak_text_async(text)
        waiter = asyncio.create_task(asyncio.to_thread(future.get))
        pending = b""
        completed = False
        try:
            while True:
                chunk = await chunks.get()
                if chunk is None:
                    break
                pending += chunk
                while len(pending) >= frame:
                    yield pending[:frame]
                    pending = pending[frame:]
            if pending:
                yield pending
            result = await waiter
            completed = True
            if result.reason != speechsdk.ResultReason.SynthesizingAudioCompleted:
                details = result.cancellation_details
                log.warning(
                    "tts.failed",
                    reason=str(getattr(details, "reason", "")),
                    error=str(getattr(details, "error_details", "")),
                )
        finally:
            if not waiter.done():
                waiter.cancel()
            synth.synthesizing.disconnect_all()
            synth.synthesis_completed.disconnect_all()
            synth.synthesis_canceled.disconnect_all()
            if not completed:
                # Cut off mid-sentence: stop it and never queue the next sentence behind it.
                try:
                    synth.stop_speaking_async()
                except Exception:  # noqa: BLE001
                    pass
                if reuse:
                    self._synth = None
                    self._busy = False
                    asyncio.create_task(self.prewarm(language))
            elif reuse:
                self._busy = False
            elif self._synth is None or self._synth_voice != voice_name:
                self._synth, self._synth_voice = synth, voice_name

    async def close(self) -> None:
        return None
