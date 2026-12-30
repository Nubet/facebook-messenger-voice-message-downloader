import {createRoot} from 'react-dom/client'
import {RuntimeController} from '../transcription-runtime/runtime-controller'
import {TranscriptionSettings} from '../ui/ModelSettings'
import '../popup/styles.css'
import {initializeDiagnostics} from '../shared/diagnostics'

initializeDiagnostics('model-manager')
const controller = new RuntimeController()
createRoot(document.getElementById('root')!).render(
  <main className="model_manager">
    <h1>Local transcription models</h1>
    <p>Keep this tab open while downloading. Models are shared by all your Messenger tabs.</p>
    <TranscriptionSettings controls={controller} standalone />
  </main>
)
window.addEventListener('pagehide', () => controller.dispose(), {once: true})
