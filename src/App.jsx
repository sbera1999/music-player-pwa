import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AUDIO_BUCKET, hasSupabase, isStorageUrl, supabase } from './supabase.js'

const CACHE_KEY = 'music-player:tracks'
const AUDIO_CACHE = 'audio-files'

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function writeCache(tracks) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(tracks))
  } catch {
    /* storage full or blocked */
  }
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

async function cacheHas(url) {
  if (!('caches' in window)) return false
  const cache = await caches.open(AUDIO_CACHE)
  return Boolean(await cache.match(url))
}

export default function App() {
  const [tracks, setTracks] = useState(readCache)
  const [currentId, setCurrentId] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.9)
  const [online, setOnline] = useState(navigator.onLine)
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [savingId, setSavingId] = useState(null)
  const [saved, setSaved] = useState({})
  const [showForm, setShowForm] = useState(false)

  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [file, setFile] = useState(null)
  const [link, setLink] = useState('')

  const audioRef = useRef(null)
  const current = useMemo(() => tracks.find((t) => t.id === currentId) || null, [tracks, currentId])

  const refreshSaved = useCallback(async (list) => {
    const map = {}
    for (const track of list) {
      map[track.id] = await cacheHas(track.url)
    }
    setSaved(map)
  }, [])

  const loadTracks = useCallback(async () => {
    if (!hasSupabase) {
      setStatus('Supabase is not configured. Cached tracks only.')
      return
    }
    setLoading(true)
    const { data, error } = await supabase
      .from('tracks')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      setStatus(`Could not load tracks from Supabase: ${error.message}`)
    } else {
      setTracks(data || [])
      writeCache(data || [])
      setStatus('')
      refreshSaved(data || [])
    }
    setLoading(false)
  }, [refreshSaved])

  useEffect(() => {
    loadTracks()
  }, [loadTracks])

  useEffect(() => {
    function goOnline() {
      setOnline(true)
      loadTracks()
    }
    function goOffline() {
      setOnline(false)
    }
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [loadTracks])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])

  function playTrack(track) {
    const audio = audioRef.current
    if (!audio) return
    const same = track.id === currentId
    if (!same) {
      setCurrentId(track.id)
      setProgress(0)
      setDuration(0)
      // Tracks in our storage allow CORS, so cache slices can be served offline.
      if (isStorageUrl(track.url)) audio.crossOrigin = 'anonymous'
      else audio.removeAttribute('crossorigin')
      audio.src = track.url
      audio.play().catch(() => {
        setPlaying(false)
        setStatus('This track could not play. Save it for offline use first if you have no network.')
      })
    } else if (audio.paused) {
      audio.play().catch(() => setPlaying(false))
    } else {
      audio.pause()
    }
  }

  function step(direction) {
    if (!tracks.length) return
    const index = tracks.findIndex((t) => t.id === currentId)
    let nextIndex = index + direction
    if (nextIndex < 0) nextIndex = tracks.length - 1
    if (nextIndex >= tracks.length) nextIndex = 0
    playTrack(tracks[nextIndex])
  }

  function seek(event) {
    const audio = audioRef.current
    if (!audio || !Number.isFinite(audio.duration)) return
    const value = Number(event.target.value)
    audio.currentTime = (value / 100) * audio.duration
    setProgress(value)
  }

  async function saveOffline(track) {
    if (!('caches' in window)) {
      setStatus('This browser cannot store tracks offline.')
      return
    }
    setSavingId(track.id)
    try {
      const response = await fetch(track.url, { mode: 'cors' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const cache = await caches.open(AUDIO_CACHE)
      await cache.put(track.url, response)
      setSaved((map) => ({ ...map, [track.id]: true }))
      setStatus(`Saved "${track.title}" for offline use.`)
    } catch (error) {
      setStatus(`Could not save "${track.title}": ${error.message}`)
    } finally {
      setSavingId(null)
    }
  }

  async function removeOffline(track) {
    if (!('caches' in window)) return
    const cache = await caches.open(AUDIO_CACHE)
    await cache.delete(track.url)
    setSaved((map) => ({ ...map, [track.id]: false }))
    setStatus(`Removed the offline copy of "${track.title}".`)
  }

  async function addTrack(event) {
    event.preventDefault()
    if (!hasSupabase) {
      setStatus('Supabase is not configured, so you cannot add tracks.')
      return
    }
    const name = title.trim()
    if (!name) {
      setStatus('Add a title first.')
      return
    }
    if (!file && !link.trim()) {
      setStatus('Choose an audio file or paste a link.')
      return
    }

    setLoading(true)
    setStatus('Saving track...')
    try {
      let url = link.trim()

      if (file) {
        const path = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
        const { error: uploadError } = await supabase.storage
          .from(AUDIO_BUCKET)
          .upload(path, file, { cacheControl: '31536000', upsert: false })
        if (uploadError) throw uploadError
        const { data: publicUrl } = supabase.storage.from(AUDIO_BUCKET).getPublicUrl(path)
        url = publicUrl.publicUrl
      }

      const { error } = await supabase
        .from('tracks')
        .insert({ title: name, artist: artist.trim() || null, url })
      if (error) throw error

      setTitle('')
      setArtist('')
      setFile(null)
      setLink('')
      setShowForm(false)
      setStatus('Track added.')
      await loadTracks()
    } catch (error) {
      setStatus(`Could not add the track: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function removeTrack(track) {
    if (!hasSupabase) return
    if (!window.confirm(`Remove "${track.title}"?`)) return
    const { error } = await supabase.from('tracks').delete().eq('id', track.id)
    if (error) {
      setStatus(`Could not remove the track: ${error.message}`)
      return
    }
    if (track.id === currentId) {
      audioRef.current?.pause()
      setCurrentId(null)
      setPlaying(false)
    }
    setTracks((list) => {
      const next = list.filter((item) => item.id !== track.id)
      writeCache(next)
      return next
    })
  }

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Music Player</h1>
          <p className="sub">
            {online ? 'Online' : 'Offline'} · {tracks.length} track{tracks.length === 1 ? '' : 's'}
            {loading ? ' · working...' : ''}
          </p>
        </div>
        <div className="top-actions">
          <button className="ghost" onClick={loadTracks} disabled={loading || !online}>
            Refresh
          </button>
          <button className="primary" onClick={() => setShowForm((value) => !value)}>
            {showForm ? 'Close' : 'Add track'}
          </button>
        </div>
      </header>

      {status ? <p className="status">{status}</p> : null}

      {showForm ? (
        <form className="card form" onSubmit={addTrack}>
          <label>
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song name" />
          </label>
          <label>
            Artist
            <input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist name" />
          </label>
          <label>
            Audio file
            <input type="file" accept="audio/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          <label>
            Or a link
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://example.com/song.mp3"
            />
          </label>
          <button className="primary" type="submit" disabled={loading}>
            Save track
          </button>
        </form>
      ) : null}

      <main className="list">
        {tracks.length === 0 ? (
          <p className="empty">
            No tracks yet. {hasSupabase ? 'Add your first track.' : 'Supabase is not configured.'}
          </p>
        ) : (
          tracks.map((track) => (
            <div
              key={track.id}
              className={`row ${track.id === currentId ? 'active' : ''}`}
              onClick={() => playTrack(track)}
            >
              <span className="play-dot">{track.id === currentId && playing ? '❚❚' : '▶'}</span>
              <span className="meta">
                <strong>{track.title}</strong>
                <small>
                  {track.artist || 'Unknown artist'}
                  {saved[track.id] ? ' · saved offline' : ''}
                </small>
              </span>
              <button
                className="ghost small"
                disabled={savingId === track.id}
                onClick={(e) => {
                  e.stopPropagation()
                  saved[track.id] ? removeOffline(track) : saveOffline(track)
                }}
              >
                {savingId === track.id ? 'Saving...' : saved[track.id] ? 'Unsave' : 'Save offline'}
              </button>
              <button
                className="ghost small"
                onClick={(e) => {
                  e.stopPropagation()
                  removeTrack(track)
                }}
              >
                Remove
              </button>
            </div>
          ))
        )}
      </main>

      <footer className="player">
        <div className="now">
          <strong>{current ? current.title : 'Nothing playing'}</strong>
          <small>{current ? current.artist || 'Unknown artist' : 'Pick a track'}</small>
        </div>
        <div className="controls">
          <button className="ghost" onClick={() => step(-1)} aria-label="Previous">
            ⏮
          </button>
          <button
            className="primary round"
            onClick={() => (current ? playTrack(current) : tracks[0] && playTrack(tracks[0]))}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <button className="ghost" onClick={() => step(1)} aria-label="Next">
            ⏭
          </button>
        </div>
        <div className="seek">
          <span>{formatTime((progress / 100) * duration)}</span>
          <input type="range" min="0" max="100" value={progress} onChange={seek} step="0.1" />
          <span>{formatTime(duration)}</span>
        </div>
        <input
          className="volume"
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          aria-label="Volume"
        />
      </footer>

      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const audio = e.currentTarget
          setDuration(audio.duration || 0)
          if (audio.duration) setProgress((audio.currentTime / audio.duration) * 100)
        }}
        onEnded={() => step(1)}
        preload="metadata"
      />
    </div>
  )
}
