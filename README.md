# Web Locks playground

Open the [live playground](https://www.aermin.top/web-lock-example/). By default it loads the `navigator.locks` polyfill and shows its version in the engine badge. To compare results, open [Native Web Locks](https://www.aermin.top/web-lock-example/?engine=native) in a browser that implements the API. Each mode uses its own resource name. Keep all tabs in the same mode for a shared-lock experiment.

## Try two readers and a writer

1. Click **Open another tab** twice. Click **Hold shared** in each of the first two tabs.
2. In the third tab, click **Hold exclusive**. The snapshot should show two held readers and one pending writer.
3. Click **Release lock** in the first tab. The writer should still be pending. Release the second reader and the writer should become the only holder.
4. Release the writer. Both snapshot counts should return to zero.

You can also try **Cancel request** on a pending writer, **Try if available** while another tab holds the lock, and **Steal lock** to see the former holder report `AbortError`. The event log belongs to the current tab. The snapshot comes from `navigator.locks.query()` and shows the demo resource across tabs.

The polyfill mode removes the native Web Locks getter in this demo document before loading the package. The browser’s normal API is available in native mode. Use HTTPS or localhost, with writable IndexedDB and localStorage. Close tabs running an older version of this demo before starting a new experiment.

## Run locally

Use Node 20–24 and install the pinned dependencies with `npm ci`. Run `npm start` and open the URL printed by the development server.

## Run the browser tests

With Python 3 available to serve the production build, run:

```sh
npx playwright install chromium
npm run e2e
```

To use an installed Chrome binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its full path. The tests open independent tabs in the same browser context and operate the demo through its controls.

To test the deployed site with the same suite, run:

```sh
DEMO_BASE_URL=https://www.aermin.top/web-lock-example/ npx playwright test
```
