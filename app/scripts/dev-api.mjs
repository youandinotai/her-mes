// Keep the development launcher portable across PowerShell, cmd, and POSIX shells.
process.env.PORT ||= '3001';
await import('../server/index.mjs');
