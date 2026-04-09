import { BrowserProvider } from 'ethers'
import { useCallback, useState } from 'react'
import { proposePartitionWithDummyData } from '../services/partitionContract'

function formatErr(err) {
  return err?.shortMessage || err?.message || String(err)
}

/**
 * @param {{ address: string | null }} opts
 */
export function usePartitionDemoTx({ address }) {
  const [partitionPending, setPartitionPending] = useState(false)

  const runProposePartitionDemo = useCallback(async () => {
    if (typeof window === 'undefined' || !window.ethereum) {
      window.alert(
        'MetaMask is not installed. Install the MetaMask extension to connect your wallet.',
      )
      return
    }
    if (!address) {
      window.alert('Connect your wallet first.')
      return
    }

    setPartitionPending(true)
    try {
      const provider = new BrowserProvider(window.ethereum)
      const signer = await provider.getSigner()
      await proposePartitionWithDummyData(signer)
    } catch (err) {
      console.error(err)
      window.alert(`proposePartition failed: ${formatErr(err)}`)
    } finally {
      setPartitionPending(false)
    }
  }, [address])

  return { partitionPending, runProposePartitionDemo }
}
