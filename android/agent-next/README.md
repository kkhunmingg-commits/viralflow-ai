phone_agent 224 (clip thread's commit 9fcdcd1 on top of claude/pc-live 9b67cf5), not on claude/pc-live on purpose: the
computers there update themselves. While this folder holds phone_agent.py, the phone-app workflow builds the APK with it
and publishes it to the separate pre-release "phone-test-next", never to "phone-test". Delete the folder once 224 (or
newer) is on claude/pc-live.
