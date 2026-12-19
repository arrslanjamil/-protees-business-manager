import { useCallback, useEffect, useRef, useState } from 'react'

export type VoiceStatus = 'idle' | 'listening' | 'processing' | 'error' | 'unsupported'

function getRecognitionCtor() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

export function useVoiceCommand() {
  const [status, setStatus] = useState<VoiceStatus>(() => (getRecognitionCtor() ? 'idle' : 'unsupported'))
  const [transcript, setTranscript] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const recognitionRef = useRef<SpeechRecognition | null>(null)
  const sessionRef = useRef(0)
  const transcriptRef = useRef('')
  const startedRef = useRef(false)
  const watchdogRef = useRef<number | null>(null)

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  const retire = useCallback((recognition: SpeechRecognition | null) => {
    if (!recognition) return
    recognition.onstart = null
    recognition.onresult = null
    recognition.onerror = null
    recognition.onend = null
    try {
      recognition.abort()
    } catch {
      // Already stopped.
    }
  }, [])

  useEffect(() => {
    return () => {
      sessionRef.current += 1
      clearWatchdog()
      retire(recognitionRef.current)
      recognitionRef.current = null
    }
  }, [retire, clearWatchdog])

  async function micAlreadyGranted(): Promise<boolean> {
    try {
      const result = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      return result.state === 'granted'
    } catch {
      return false
    }
  }

  // A brand-new recognizer is created for every command. Reusing one object
  // after it has ended makes browsers (especially mobile ones) ignore or reject
  // the second start(), which looked like "the second voice command does nothing".
  const begin = useCallback(
    (attempt: number) => {
      const Ctor = getRecognitionCtor()
      if (!Ctor) {
        setStatus('unsupported')
        return
      }

      clearWatchdog()
      retire(recognitionRef.current)
      const session = ++sessionRef.current
      transcriptRef.current = ''
      startedRef.current = false
      setTranscript('')
      setErrorMessage(null)

      const recognition = new Ctor()
      recognition.lang = 'en-US'
      recognition.continuous = false
      recognition.interimResults = true
      recognition.maxAlternatives = 1

      recognition.onstart = () => {
        if (session !== sessionRef.current) return
        startedRef.current = true
        clearWatchdog()
        setStatus('listening')
        setErrorMessage(null)
      }
      recognition.onresult = (event: SpeechRecognitionEvent) => {
        if (session !== sessionRef.current) return
        let text = ''
        for (let i = 0; i < event.results.length; i++) {
          const piece = event.results[i][0].transcript
          // Some Android browsers repeat the growing phrase in each result;
          // keep the longer one instead of appending it twice.
          text = text && piece.trim().startsWith(text.trim()) ? piece : text + piece
        }
        transcriptRef.current = text
        setTranscript(text)
      }
      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        if (session !== sessionRef.current) return
        if (event.error === 'aborted') return
        clearWatchdog()
        setStatus('error')
        setErrorMessage(
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Microphone access was denied.'
            : event.error === 'no-speech'
              ? "I didn't hear anything. Tap Try again and speak."
              : event.error === 'audio-capture'
                ? 'No microphone was found.'
                : `Speech error: ${event.error}`
        )
      }
      recognition.onend = () => {
        if (session !== sessionRef.current) return
        clearWatchdog()
        const heard = transcriptRef.current.trim() !== ''
        setStatus((prev) => (prev !== 'listening' ? prev : heard ? 'processing' : 'error'))
        if (!heard) setErrorMessage((prev) => prev ?? "I didn't hear anything. Tap Try again and speak.")
      }

      recognitionRef.current = recognition
      try {
        recognition.start()
      } catch {
        setStatus('error')
        setErrorMessage('Could not start the microphone. Tap Try again.')
        return
      }

      // If the microphone never reports that it started (a common mobile
      // glitch on the second use), retry once with a fresh recognizer, then
      // say so instead of staying silent. Skipped while the permission prompt
      // may still be open.
      void micAlreadyGranted().then((granted) => {
        if (!granted || session !== sessionRef.current || startedRef.current) return
        watchdogRef.current = window.setTimeout(() => {
          if (session !== sessionRef.current || startedRef.current) return
          if (attempt < 2) {
            begin(attempt + 1)
          } else {
            retire(recognitionRef.current)
            setStatus('error')
            setErrorMessage("The microphone didn't start. Tap Try again.")
          }
        }, 3000)
      })
    },
    [retire, clearWatchdog]
  )

  const start = useCallback(() => begin(1), [begin])

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop()
    } catch {
      // Already stopped.
    }
  }, [])

  const reset = useCallback(() => {
    sessionRef.current += 1
    clearWatchdog()
    retire(recognitionRef.current)
    recognitionRef.current = null
    transcriptRef.current = ''
    setTranscript('')
    setStatus(getRecognitionCtor() ? 'idle' : 'unsupported')
    setErrorMessage(null)
  }, [retire, clearWatchdog])

  return { status, transcript, errorMessage, start, stop, reset, setStatus }
}
