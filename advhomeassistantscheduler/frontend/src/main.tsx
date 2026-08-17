// scheduler_unified/frontend/src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App'; // Your root application component

// Import PatternFly base CSS - Essential for styling
import '@patternfly/react-core/dist/styles/base.css';

// Optional: Import any global custom CSS you might have
// import './index.css';

// Find the root element in your public/index.html (usually <div id="root"></div>)
const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error("Failed to find the root element. Make sure your public/index.html has an element with id='root'.");
}

// Create the React root and render the App component
const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);