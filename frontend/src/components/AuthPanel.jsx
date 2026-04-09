import { useState } from 'react'
import { useAuth } from '../hooks/useAuth'

export function AuthPanel() {
  const { configured, userEmail, loading, signUp, signIn, signOut } = useAuth()
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)
  const [infoMessage, setInfoMessage] = useState(null)

  if (!configured) {
    return (
      <div className="auth-panel auth-panel--notice">
        <p className="auth-panel__notice">
          Auth: add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to{' '}
          <code>.env</code> to enable sign up / login.
        </p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="auth-panel">
        <p className="auth-panel__status">Checking session…</p>
      </div>
    )
  }

  if (userEmail) {
    return (
      <div className="auth-panel auth-panel--signed-in">
        <p className="auth-panel__user">
          <span className="auth-panel__label">Signed in:</span>{' '}
          <span className="auth-panel__email" title={userEmail}>
            {userEmail}
          </span>
        </p>
        <button type="button" className="btn-secondary" onClick={() => signOut()}>
          Sign out
        </button>
      </div>
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setFormError(null)
    setInfoMessage(null)
    const trimmed = email.trim()
    if (!trimmed || !password) {
      setFormError('Enter email and password.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'signup') {
        const { error, needsEmailConfirmation } = await signUp(trimmed, password)
        if (error) {
          setFormError(error.message)
          return
        }
        if (needsEmailConfirmation) {
          setInfoMessage('Check your email to confirm your account, then sign in.')
          setPassword('')
        }
      } else {
        const { error } = await signIn(trimmed, password)
        if (error) {
          setFormError(error.message)
          return
        }
        setPassword('')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-panel">
      <h2 className="auth-panel__title">{mode === 'login' ? 'Log in' : 'Sign up'}</h2>
      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="auth-form__field">
          <span className="auth-form__label">Email</span>
          <input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
        </label>
        <label className="auth-form__field">
          <span className="auth-form__label">Password</span>
          <input
            type="password"
            name="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </label>
        {formError && (
          <p className="auth-form__error" role="alert">
            {formError}
          </p>
        )}
        {infoMessage && (
          <p className="auth-form__info" role="status">
            {infoMessage}
          </p>
        )}
        <button type="submit" className="btn-primary auth-form__submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
        </button>
      </form>
      <p className="auth-panel__switch">
        {mode === 'login' ? (
          <>
            No account?{' '}
            <button type="button" className="link-button" onClick={() => setMode('signup')}>
              Sign up
            </button>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <button type="button" className="link-button" onClick={() => setMode('login')}>
              Log in
            </button>
          </>
        )}
      </p>
    </div>
  )
}
