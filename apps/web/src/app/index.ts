import '../ui/index.ts';
import './app.css';
import { createRoot } from 'react-dom/client';
import { createElement } from 'react';
import { App, AppBoundary } from './App.tsx';
import { browserIssue } from '../net/index.ts';

window.addEventListener('error',()=>browserIssue('CLIENT_ERROR'));
window.addEventListener('unhandledrejection',event=>{
  if (!(event.reason instanceof DOMException && event.reason.name === 'AbortError')) browserIssue('CLIENT_ERROR');
});

createRoot(document.getElementById('root')!).render(createElement(AppBoundary, { children: createElement(App) }));
