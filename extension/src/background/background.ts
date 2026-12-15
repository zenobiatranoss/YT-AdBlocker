import { startLifecycle } from "./lifecycle"
import { handleMessage } from "./message-router"
import { startMessageServer } from "../messaging/server"
import { startRequestFiltering } from "./request-manager"

// listeners must be registered synchronously, otherwise firefox may
// wake the event page and deliver the event before anyone is listening
startLifecycle()
startMessageServer(handleMessage)
startRequestFiltering()
