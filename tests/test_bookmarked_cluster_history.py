import datetime as dt

from geo_activity_playground.core.datamodel import DB, Activity, TileVisit
from geo_activity_playground.features.explorer.clustering import (
    compute_current_state_for_zoom,
    get_bookmarked_cluster_size_history_df,
    mark_cluster_history_stale,
    rebuild_cluster_history_if_stale,
)
from geo_activity_playground.features.explorer.model import ExplorerTileBookmark


def _seed_clusters(app):
    """Two small clusters later join, while a larger one stays elsewhere."""

    def cross(x, y):
        return {(x, y), (x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)}

    with app.app_context():
        early = dt.datetime(2025, 12, 29, 10)
        bridge = dt.datetime(2026, 1, 3, 10)
        later = dt.datetime(2026, 1, 5, 10)
        left = cross(100, 200) | cross(101, 200)
        right = cross(104, 200) | cross(105, 200)
        other = set().union(*(cross(x, 300) for x in range(500, 510)))
        new = (cross(102, 200) | cross(103, 200)) - left - right
        seen = set()
        for activity_id, (time, tiles) in enumerate(
            [(early, left | right | other), (bridge, new), (later, {(900, 900)})],
            start=1,
        ):
            DB.session.add(Activity(id=activity_id, name=f"Ride {activity_id}"))
            for x, y in sorted(tiles - seen):
                DB.session.add(
                    TileVisit(
                        zoom=17,
                        tile_x=x,
                        tile_y=y,
                        first_activity_id=activity_id,
                        first_time=time,
                        last_activity_id=activity_id,
                        last_time=time,
                        visit_count=1,
                    )
                )
            seen |= tiles
        # The bookmark itself is on the bridge, first activated in 2026.
        DB.session.add_all(
            [
                ExplorerTileBookmark(
                    id=1, name="Region", zoom=17, tile_x=102, tile_y=200
                ),
                ExplorerTileBookmark(
                    id=2, name="Other region", zoom=17, tile_x=500, tile_y=300
                ),
                ExplorerTileBookmark(
                    id=3, name="Unclustered", zoom=17, tile_x=900, tile_y=900
                ),
            ]
        )
        DB.session.commit()
        compute_current_state_for_zoom(17)
        mark_cluster_history_stale([17])


def test_bookmark_history_follows_largest_predecessor_and_mergers(app):
    _seed_clusters(app)
    with app.app_context():
        assert rebuild_cluster_history_if_stale(17)
        history = get_bookmarked_cluster_size_history_df(17, (102, 200))
        assert list(history.max_cluster_size) == [2, 2, 6, 6]
        assert list(history.time.dt.to_pydatetime()) == [
            dt.datetime(2025, 12, 29, 10),
            dt.datetime(2026, 1, 1),
            dt.datetime(2026, 1, 3, 10),
            dt.datetime(2026, 1, 5, 10),
        ]
        other = get_bookmarked_cluster_size_history_df(17, (500, 300))
        assert list(other.max_cluster_size) == [10, 10, 10]
        assert get_bookmarked_cluster_size_history_df(17, (900, 900)).empty
        assert get_bookmarked_cluster_size_history_df(14, (102, 200)).empty


def test_bookmark_plot_routes_and_ui(client, app):
    _seed_clusters(app)
    response = client.get("/explorer/17/server-side")
    assert response.status_code == 200
    assert b"Bookmarked cluster history" in response.data
    assert b"/explorer/17/evolution/bookmark/1.json" in response.data
    assert b"/explorer/17/evolution/bookmark/2.json" in response.data
    assert b"/explorer/17/evolution/bookmark/3.json" not in response.data

    response = client.get("/explorer/17/evolution/bookmark/1.json")
    assert response.status_code == 200
    spec = response.get_json()["spec"]
    assert spec
    values = next(
        data["values"]
        for data in spec["data"]
        if data.get("values") and "max_cluster_size" in data["values"][0]
    )
    assert [point["max_cluster_size"] for point in values] == [2, 2, 6, 6]
    assert client.get("/explorer/17/evolution/bookmark/3.json").get_json() == {
        "spec": None
    }
    assert client.get("/explorer/17/evolution/bookmark/999.json").status_code == 404
    assert client.get("/explorer/14/evolution/bookmark/1.json").status_code == 404
