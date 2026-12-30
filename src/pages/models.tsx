import {createRoot} from 'react-dom/client'
import {RuntimeController} from '../transcription-runtime/runtime-controller'
import {LanguagePreference} from '../ui/LanguagePreference'
import {LanguageManager} from '../ui/LanguageManager'
import '../popup/styles.css'
import {initializeDiagnostics} from '../shared/diagnostics'

initializeDiagnostics('model-manager')
const controller = new RuntimeController()
createRoot(document.getElementById('root')!).render(
  <main className="model_manager">
    <h1>Transcription languages</h1>
    <LanguagePreference />
    <LanguageManager controls={controller} />
  </main>
)
window.addEventListener('pagehide', () => controller.dispose(), {once: true})
