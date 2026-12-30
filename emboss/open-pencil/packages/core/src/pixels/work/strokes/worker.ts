import { serve } from '@open-pencil/pixels'

serve({
  postMessage: (message, transfer) => self.postMessage(message, { transfer }),
  addEventListener: (type, listener) => self.addEventListener(type, listener)
})
