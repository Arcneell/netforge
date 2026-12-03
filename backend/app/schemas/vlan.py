"""VLANs."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import PatchModel


class VlanBase(BaseModel):
    vlan_id: int = Field(ge=1, le=4094)
    name: str = Field(min_length=1, max_length=100)
    description: str | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class VlanCreate(VlanBase):
    pass


class VlanUpdate(PatchModel):
    non_nullable = frozenset({"vlan_id", "name"})

    vlan_id: int | None = Field(default=None, ge=1, le=4094)
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class VlanRead(VlanBase):
    model_config = ConfigDict(from_attributes=True)
    id: int


class VlanMatrixSite(BaseModel):
    id: int
    code: str
    name: str


class VlanMatrixSubnet(BaseModel):
    id: int
    cidr: str
    used: int
    usable: int


class VlanMatrixCell(BaseModel):
    site_id: int
    subnets: list[VlanMatrixSubnet]


class VlanMatrixRow(BaseModel):
    id: int
    vlan_id: int
    name: str
    color: str | None
    description: str | None
    port_count: int
    cells: list[VlanMatrixCell]


class VlanMatrix(BaseModel):
    sites: list[VlanMatrixSite]
    vlans: list[VlanMatrixRow]


class VlanDetailSite(BaseModel):
    id: int
    code: str
    name: str
    subnet_count: int
    port_count: int


class VlanDetailSubnet(BaseModel):
    id: int
    cidr: str
    site_id: int
    site_code: str
    vrf_id: int | None
    description: str | None
    used: int
    usable: int


class VlanPortRef(BaseModel):
    port_id: int
    port_number: int
    port_label: str | None
    mode: str
    tagged: bool
    switch_id: int
    switch_name: str
    site_id: int | None


class VlanDetail(BaseModel):
    vlan: VlanRead
    sites: list[VlanDetailSite]
    subnets: list[VlanDetailSubnet]
    ports: list[VlanPortRef]
    ports_total: int
