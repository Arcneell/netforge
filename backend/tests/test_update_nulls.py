"""Explicit JSON null on a NOT NULL column is a 422, absent stays unchanged."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.schemas.device import DeviceUpdate
from app.schemas.ip import IpUpdate
from app.schemas.link import LinkUpdate
from app.schemas.port import PortUpdate
from app.schemas.room import RoomUpdate
from app.schemas.site import SiteUpdate
from app.schemas.subnet import SubnetUpdate
from app.schemas.switch import SwitchUpdate
from app.schemas.vlan import VlanUpdate
from app.schemas.vrf import VrfUpdate
from app.schemas.webhook import WebhookUpdate

NOT_NULL_FIELDS = [
    (DeviceUpdate, "name"),
    (DeviceUpdate, "type"),
    (IpUpdate, "subnet_id"),
    (IpUpdate, "address"),
    (IpUpdate, "status"),
    (LinkUpdate, "link_type"),
    (PortUpdate, "mode"),
    (PortUpdate, "admin_status"),
    (RoomUpdate, "site_id"),
    (RoomUpdate, "code"),
    (SiteUpdate, "code"),
    (SiteUpdate, "name"),
    (SubnetUpdate, "cidr"),
    (SubnetUpdate, "site_id"),
    (SubnetUpdate, "dhcp_enabled"),
    (SwitchUpdate, "name"),
    (VlanUpdate, "vlan_id"),
    (VlanUpdate, "name"),
    (VrfUpdate, "name"),
    (WebhookUpdate, "name"),
    (WebhookUpdate, "url"),
    (WebhookUpdate, "events"),
    (WebhookUpdate, "enabled"),
]


@pytest.mark.parametrize(
    ("schema", "field"), NOT_NULL_FIELDS, ids=lambda v: getattr(v, "__name__", v)
)
def test_put_not_null_fields_null_is_422(schema: type, field: str) -> None:
    with pytest.raises(ValidationError) as exc:
        schema.model_validate({field: None})
    assert field in str(exc.value)


def test_put_ip_address_null_is_422() -> None:
    with pytest.raises(ValidationError):
        IpUpdate.model_validate({"address": None})


def test_put_subnet_cidr_null_is_422() -> None:
    with pytest.raises(ValidationError):
        SubnetUpdate.model_validate({"cidr": None})


def test_absent_fields_stay_unset() -> None:
    assert IpUpdate.model_validate({}).model_dump(exclude_unset=True) == {}
    assert SubnetUpdate.model_validate({"description": "x"}).model_dump(
        exclude_unset=True
    ) == {"description": "x"}


@pytest.mark.parametrize("field", ["vrf_id", "parent_subnet_id", "description", "vlan_id"])
def test_nullable_subnet_fields_still_accept_null(field: str) -> None:
    patch = SubnetUpdate.model_validate({field: None}).model_dump(exclude_unset=True)
    assert patch == {field: None}


def test_switch_snmp_community_semantics_unchanged() -> None:
    assert SwitchUpdate.model_validate({}).model_dump(exclude_unset=True) == {}
    assert SwitchUpdate.model_validate({"snmp_community": ""}).snmp_community == ""
