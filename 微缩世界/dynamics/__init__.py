"""Reusable humanoid animation and scene dynamics. Metres, seconds, Z up.

Import this package from ordinary Python. Blender-specific code lives in the
blender_* modules and does not run during offline numerical preparation.
"""
from importlib import import_module
__version__='4.0.0'
_API={
    'human':('Body','Human','HumanBase','Rig','generate'),
    'locomotion3':('adapt','articulate'),
    'retarget':('Take','Track','read','raw'),
    'contact':('Options','Surface','solve','inspect','mass_center','sole_points','support_area'),
    'ground':('Terrain',),
    'volume':('convex','from_object'),
    'avatar':('Avatar',),
    'pose':('adjust',),
    'coupling':('drivers','contact_config','interact','coupled'),
    'response':('respond',),
    'movement':('sequence','splice','retime','warp','flight','place','Payload'),
    'handles':('Handle','Load','carry','palm_rotation'),
    'grasp':('Rail',),
    'footprints':('soft','imprint'),
    'attention':('Look',),
    'detail':('expression',),
    'cooperate':('fit_rigid','team_lift','paired','Ensemble'),
    'camera':('follow','body_bounds'),
    'breakage':('bake','validate','replay','prop_track'),
    'acoustics':('Listener','Sound')
}
_modules={name:module for module,items in _API.items() for name in items}
__all__=list(_modules)
def __getattr__(name):
    if name not in _modules:raise AttributeError(name)
    value=getattr(import_module('.'+_modules[name],__name__),name)
    globals()[name]=value
    return value
def __dir__():return sorted(set(globals())|set(__all__))

