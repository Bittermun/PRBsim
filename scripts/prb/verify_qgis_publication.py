"""Observe QGIS's native interval reload of a published observation layer."""
import json
import sys
from urllib.parse import urljoin

from qgis.PyQt.QtCore import QDate, QEventLoop, QTimer
from qgis.core import Qgis, QgsApplication, QgsVectorLayer


def snapshot(layer):
    columns = ("recordId", "label", "observationDate", "accuracyMeters", "sourceId", "license", "reviewStatus", "revision")
    features = []
    for feature in layer.getFeatures():
        point = feature.geometry().asPoint()
        attributes = {field: feature[field] for field in columns}
        if isinstance(attributes["observationDate"], QDate):
            attributes["observationDate"] = attributes["observationDate"].toPyDate().isoformat()
        features.append({"attributes": attributes,
                         "coordinates": [point.x(), point.y()]})
    return {"version": Qgis.QGIS_VERSION, "provider": layer.providerType(),
            "records": sorted(features, key=lambda row: row["attributes"]["recordId"])}


def wait_for_refresh(layer, before, interval_ms):
    loop = QEventLoop()
    update = None

    def inspect():
        nonlocal update
        current = snapshot(layer)
        if current != before:
            update = current
            loop.quit()

    observer = QTimer()
    observer.timeout.connect(inspect)
    observer.start(100)
    deadline = QTimer()
    deadline.setSingleShot(True)
    deadline.timeout.connect(loop.quit)
    deadline.start(20000)

    layer.setAutoRefreshInterval(interval_ms)
    layer.setAutoRefreshMode(Qgis.AutoRefreshMode.ReloadData)
    print(json.dumps(before), flush=True)
    loop.exec()
    layer.setAutoRefreshMode(Qgis.AutoRefreshMode.Disabled)
    observer.stop()
    deadline.stop()
    if update is None:
        raise TimeoutError("QGIS did not pick up a changed release within 20 seconds.")
    return update


def main():
    app = QgsApplication([], False)
    app.initQgis()
    layer = QgsVectorLayer(sys.argv[1], "PRB observation publication", "ogr")
    if not layer.isValid():
        raise RuntimeError(layer.error().summary())
    after = wait_for_refresh(layer, snapshot(layer), int(sys.argv[2]))
    print(json.dumps(after), flush=True)
    archive = QgsVectorLayer(urljoin(sys.argv[1], "releases/1.geojson"), "First release", "ogr")
    if not archive.isValid():
        raise RuntimeError(archive.error().summary())
    print(json.dumps(snapshot(archive)), flush=True)
    del archive
    del layer
    app.exitQgis()


if __name__ == "__main__":
    main()
