import React from 'react';
import { createRoot } from 'react-dom/client';
import packageInfo from 'navigator.locks/package.json';
import App from './App';

const root = createRoot(document.getElementById('root')!);
const useNative = new URLSearchParams(window.location.search).get('engine') === 'native';

// 仅在演示页显式选择原生或 polyfill，以便两个标签页能用同一种实现复现场景。
// Select one implementation in this demo document so every tab can repeat the same scenario.
async function startDemo() {
  if (!window.isSecureContext) {
    throw new Error('Open the demo over HTTPS or localhost to use Web Locks.');
  }

  if (useNative) {
    if (!navigator.locks) {
      throw new Error('This browser does not provide native Web Locks.');
    }
  } else {
    // 先移除本页的原生入口再加载包，否则支持 Web Locks 的浏览器会跳过 polyfill。
    // Remove the native getter in this document before importing the package so it installs here.
    Reflect.deleteProperty(Navigator.prototype, 'locks');
    if ('locks' in navigator) {
      throw new Error('The native locks property could not be removed in this page.');
    }
    await import('navigator.locks');
    if (!window.navigator.locks) {
      throw new Error('The Web Locks polyfill could not be installed.');
    }
  }

  const implementation = useNative ? 'Native Web Locks' : 'Polyfill ' + packageInfo.version;
  root.render(<React.StrictMode><App implementation={implementation} /></React.StrictMode>);
}

startDemo().catch((error: Error) => {
  root.render(
    <main>
      <h1>Web Locks playground</h1>
      <p role="alert">{error.message}</p>
      {window.isSecureContext && (
        <a href={useNative ? '?engine=polyfill' : '?engine=native'}>
          {useNative ? 'Try the polyfill' : 'Try native Web Locks'}
        </a>
      )}
    </main>
  );
});
