using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Runtime;

namespace MonitorArchitectureComparison
{
    public sealed class ProbePlugin
    {
        [CommandMethod("MONPLUGINPROBE", CommandFlags.Modal)]
        public void Probe()
        {
            Document document = Application.DocumentManager.MdiActiveDocument;
            Editor editor = document.Editor;
            editor.WriteMessage("\nMON_PLUGIN_PROBE=OK");
        }
    }
}
