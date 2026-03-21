# Tasks

## Plan
- [x] Identify process blocking port 8080
- [x] Terminate blocking process
- [x] Verify npm start works

## Progress
- [x] Run Get-NetTCPConnection
- [x] Kill PIDs
- [x] Run npm start

## Review
- [x] Port 8080 freed
- [x] Node started without EADDRINUSE error.


## Subsequent Fix
- [x] Identified that a background terminal was still running node.
- [x] Killed all background node processes via Stop-Process.
- [x] Restarted npm start successfully.


## Git Push
- [ ] Stage new and modified files
- [ ] Commit changes
- [ ] Push to origin main
