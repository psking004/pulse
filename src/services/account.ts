import { edgeFunctionError, requireClient } from '@/services/client';

/**
 * Ask the server to remove the signed-in account and all of its records. The
 * service-role key is used only inside the Edge Function.
 */
export async function deleteAccount(): Promise<void> {
  const { error } = await requireClient().functions.invoke('delete-account', { body: {} });
  if (error) {
    throw new Error(await edgeFunctionError(error, 'Could not delete the account. Please try again.'));
  }
}
