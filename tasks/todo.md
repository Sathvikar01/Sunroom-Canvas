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


## Git Review
- [x] Changes successfully pushed to main branch


## Unstoppable Port Fix
- [ ] Analyze server.js for duplicate listener binds.
- [ ] Modify server.js to use an alternative port dynamically if 8080 is blocked.
- [ ] Kill all node/listening processes forcefully.
- [ ] Start server and verify.
- [ ] Commit and push changes.


## Robust Start Implementation
- [x] Catch unhandled 'error' emitted by WebSocketServer.
- [x] Configure http server port fallback mechanism.
- [x] Successfully verified server starts on alternate ports when 8080 is blocked.
- [ ] Push to Github.


## Robust Start Implementation
- [x] Catch unhandled error emitted by WebSocketServer.
- [x] Configure http server port fallback mechanism.
- [x] Successfully verified server starts on alternate ports when 8080 is blocked.
- [ ] Push to Github.
