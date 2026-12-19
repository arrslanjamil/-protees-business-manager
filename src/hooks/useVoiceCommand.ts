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
      retire(recognitionRef.current)
      recognitionRef.current = null
    }
  }, [retire])

  // A brand-new recognizer is created for every command. Reusing one object
  // after it has ended makes browsers (especially Safari) ignore or reject the
  // second start(), which looked like "the second voice command does nothing".
  const start = useCallback(() => {
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      setStatus('unsupported')
      return
    }

    retire(recognitionRef.current)
    const session = ++sessionRef.current
    transcriptRef.current = ''
    setTranscript('')
    setErrorMessage(null)

    const recognition = new Ctor()
    recognition.lang = 'en-US'
    recognition.continuous = false
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    recognition.onstart = () => {
      if (session !== sessionRef.current) return
      setStatus('listening')
      setErrorMessage(null)
    }
    recognition.onresult = (event: SpeechRecognitionEvent) => {
      if (session !== sessionRef.current) return
      let text = ''
      for (let i = 0; i < event.results.length; i++) {
        text += event.results[i][0].transcript
      }
      transcriptRef.current = text
      setTranscript(text)
    }
    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (session !== sessionRef.current) return
      if (event.error === 'aborted') return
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
      setStatus((prev) => {
        if (prev !== 'listening') return prev
        return transcriptRef.current.trim() ? 'processing' : 'error'
      })
      if (!transcriptRef.current.trim()) {
        setErrorMessage((prev) => prev ?? "I didn't hear anything. Tap Try again and speak.")
      }
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
    } catch {
      setStatus('error')
      setErrorMessage('Could not start the microphone. Tap Try again.')
    }
  }, [retire])

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop()
    } catch {
      // Already stopped.
    }
  }, [])

  const reset = useCallback(() => {
    sessionRef.current += 1
    retire(recognitionRef.current)
    recognitionRef.current = null
    transcriptRef.current = ''
    setTranscript('')
    setStatus(getRecognitionCtor() ? 'idle' : 'unsupported')
    setErrorMessage(null)
  }, [retire])

  return { status, transcript, errorMessage, start, stop, reset, setStatus }
}
