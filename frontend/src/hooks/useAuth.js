import { useContext } from 'react'
import { SessionContext } from '../context/sessionContext'

export function useAuth() {
  const ctx = useContext(SessionContext)
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return ctx
}
