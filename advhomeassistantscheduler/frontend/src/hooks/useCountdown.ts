// src/hooks/useCountdown.ts
import { useState, useEffect } from 'react';

const formatPlural = (num: number, singular: string): string => {
    return `${num} ${singular}${num !== 1 ? 's' : ''}`;
};

const calculateRemainingTime = (targetDateUtc: string | null | undefined): string => {
    if (!targetDateUtc) {
        return 'No upcoming action';
    }

    const targetTime = new Date(targetDateUtc).getTime();
    const now = new Date().getTime();
    const difference = targetTime - now;

    if (difference <= 0) {
        // If it was in the last 5 minutes, show "recently"
        if (difference > -5 * 60 * 1000) {
            return 'Triggered recently';
        }
        return 'No upcoming action';
    }

    const seconds = Math.floor((difference / 1000) % 60);
    const minutes = Math.floor((difference / 1000 / 60) % 60);
    const hours = Math.floor((difference / (1000 * 60 * 60)) % 24);
    const days = Math.floor(difference / (1000 * 60 * 60 * 24));

    if (days > 0) return `in ${formatPlural(days, 'day')}`;
    if (hours > 0) return `in ${formatPlural(hours, 'hour')} ${formatPlural(minutes, 'min')}`;
    if (minutes > 0) return `in ${formatPlural(minutes, 'min')} ${formatPlural(seconds, 'sec')}`;
    
    return `in ${formatPlural(seconds, 'sec')}`;
};


export function useCountdown(targetDateUtc: string | null | undefined) {
    const [display, setDisplay] = useState(() => calculateRemainingTime(targetDateUtc));

    useEffect(() => {
        // Update immediately when the target date changes
        setDisplay(calculateRemainingTime(targetDateUtc));

        if (!targetDateUtc) {
            return;
        }

        const intervalId = setInterval(() => {
            setDisplay(calculateRemainingTime(targetDateUtc));
        }, 1000); // Update every second

        // Cleanup function to clear the interval
        return () => clearInterval(intervalId);
    }, [targetDateUtc]);

    return display;
}