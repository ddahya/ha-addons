// src/hooks/useHaTheme.ts
import { useState, useEffect } from 'react';

// Define the shape of the user object we expect from Home Assistant
interface HaUser {
    themes?: {
        theme?: string;
    };
}

export function useHaTheme() {
    // State to hold the theme, defaulting to the user's OS preference
    const [isDark, setIsDark] = useState(
        () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    );

    useEffect(() => {
        // Function to apply the theme class to the document
        const applyTheme = (dark: boolean) => {
            document.documentElement.classList.toggle('pf-v5-theme-dark', dark);
        };

        // Apply the initial theme
        applyTheme(isDark);

        // Handler for all incoming messages from Home Assistant
        const handleMessage = (event: MessageEvent) => {
            if (event.data && event.source === window.parent) {
                // This is a theme change event from HA
                if (event.data.type === 'hass-theme-change') {
                    const newIsDark = event.data.payload.theme === 'dark';
                    setIsDark(newIsDark);
                    applyTheme(newIsDark);
                    return;
                }
                
                // This is the response to our initial 'get_user' request
                if (event.data.type === 'result' && event.data.success) {
                    const user = event.data.result as HaUser;
                    if (user.themes?.theme) {
                        const newIsDark = user.themes.theme === 'dark';
                        setIsDark(newIsDark);
                        applyTheme(newIsDark);
                    }
                }
            }
        };

        window.addEventListener('message', handleMessage);

        // --- Actively request the initial theme state from HA ---
        // This is the key part that fixes the initial load issue.
        if (window.parent !== window) {
             window.parent.postMessage({ type: 'hass-get-user' }, '*');
        }

        // Cleanup function to remove the listener when the component unmounts
        return () => {
            window.removeEventListener('message', handleMessage);
        };
    }, []); // The empty dependency array ensures this runs only once on mount

    return isDark;
}