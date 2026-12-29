import {
  activeStorageProviderID,
  isStorageConfigured,
  readStoragePreferences
} from '@/app/integrations/storage'

import { saveDestinationKey, type SaveDestination } from './model'

/** Everywhere this device can save a document to now: the bucket set up in Settings, if any. */
export async function listSaveDestinations(): Promise<SaveDestination[]> {
  const providerId = activeStorageProviderID.value
  if (!(await isStorageConfigured(providerId))) return []
  const location = { providerId }
  const bucket = readStoragePreferences(providerId).bucket.trim()
  return [
    {
      key: saveDestinationKey(location),
      location,
      label: bucket || providerId
    }
  ]
}
