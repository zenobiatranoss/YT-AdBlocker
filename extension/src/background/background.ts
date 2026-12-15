import { startLifecycle } from "./lifecycle"
import { handleMessage } from "./message-router"
import { startMessageServer } from "../messaging/server"
import { startRequestFiltering } from "./request-manager"

// register everything right here at the top level, synchronously. firefox kills the
// event page when it's idle and wakes it for an event, and if our listener isn't
// attached by the time the script finishes its first run, that event is just gone.
// learned this the annoying way: an `await` before addListener = flaky toggle.
startLifecycle()
startMessageServer(handleMessage)
// this one is last only because it's the heaviest (it builds the rule engine)
startRequestFiltering()
