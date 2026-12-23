'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { useSupabaseClient } from '@/shared/lib/supabase/client';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { observeTimetableAuth, timetableDiagnosticsEnabled } from '@/lib/sentry/timetable-diagnostic';

// Create context
type AuthContextType = {
  session: Session | null;
  isLoading: boolean;
  supabase: ReturnType<typeof useSupabaseClient>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Provider component
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const supabase = useSupabaseClient();
  const queryClient = useQueryClient();
  const { setUser, setLoading } = useAuthStore();

  useEffect(() => {
    Sentry.setUser(
      session?.user
        ? { id: session.user.id, email: session.user.email }
        : null,
    );
  }, [session]);

  useEffect(() => {
    // Compare the existing SDK callback's account only within this subscription.
    // The diagnostic receives the classification and presence, never the account.
    let observedAccount: string | undefined;
    // Get initial session (already validated by middleware)
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.error('Error getting session:', error);
        setSession(null);
        setUser(null);
      } else if (session) {
        setSession(session);
        setUser(session.user);
      } else {
        setSession(null);
        setUser(null);
      }
      setIsLoading(false);
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (timetableDiagnosticsEnabled) {
          const account = session?.user.id;
          const sameAccount = account !== undefined && account === observedAccount;
          observedAccount = account;
          observeTimetableAuth(Boolean(session), _event === 'TOKEN_REFRESHED' && sameAccount ?
            'same_session_refresh' : 'boundary');
        }
        // For SIGNED_OUT events, set user to null immediately
        if (_event === 'SIGNED_OUT') {
          queryClient.removeQueries({ queryKey: ['student'] });
          setSession(null);
          setUser(null);
          setIsLoading(false);
          setLoading(false);
          return;
        }
        
        // For events with a session, use session user directly
        // Only validate if session user is missing (shouldn't happen, but safety check)
        if (session) {
          setSession(session);
          // A pre-restore initial fetch may still return null. Cancel it first;
          // invalidation alone can reuse that request when no data is cached yet.
          void queryClient.cancelQueries({ queryKey: ['student', 'profile'] }).then(() =>
            queryClient.invalidateQueries({ queryKey: ['student', 'profile'] }),
          );
          // Use session.user directly - it's already validated by Supabase
          // Only call getUser() if session.user is missing (edge case)
          if (session.user) {
            setUser(session.user);
          } else {
            // Fallback: only validate if session.user is missing
            supabase.auth.getUser().then(({ data: { user }, error }) => {
              if (error || !user) {
                console.error('User validation failed in auth change:', error);
                setSession(null);
                setUser(null);
              } else {
                setUser(user);
              }
            });
          }
          setIsLoading(false);
          setLoading(false);
        } else {
          setSession(null);
          setUser(null);
          setIsLoading(false);
          setLoading(false);
        }
      }
    );

    // Cleanup subscription on unmount
    return () => {
      subscription.unsubscribe();
      if (timetableDiagnosticsEnabled) observeTimetableAuth(undefined, 'boundary');
    };
  }, [supabase.auth, setUser, setLoading, queryClient]);

  return (
    <AuthContext.Provider value={{ session, isLoading, supabase }}>
      {children}
    </AuthContext.Provider>
  );
}

// Custom hook for using the context
export function useAuth() {
  const context = useContext(AuthContext);
  
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  
  return context;
}
