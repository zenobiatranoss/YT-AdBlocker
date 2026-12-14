import { startLifecycle } from "./lifecycle"
import { handleMessage } from "./message-router"
import { startMessageServer } from "../messaging/server"
import { startRequestFiltering } from "./request-manager"

// Listeners must be registered synchronously so the event page can wake up.
startLifecycle()
startMessageServer(handleMessage)
startRequestFiltering()
